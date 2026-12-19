import Foundation
import Metal

// GPU time of one blocked-prefill attention launch: today's per-query kernel
// (the paired one the engine runs for blocks of 32 positions or more, or the
// single one below that) against the block products, for blocks of N
// positions whose last position sees L keys. Command-buffer GPU time, one
// launch per command buffer, median of the repetitions after a warm-up.
// Run from the repository root:
//   swiftc -O inference/tests/prefill_attention_block_timing_metal.swift -o /tmp/pabt
//   /tmp/pabt inference/src [fp16|fp32] [N,N,...] [L,L,...] [repetitions]
setvbuf(stdout, nil, _IOLBF, 0)
let arguments = CommandLine.arguments
let directory = URL(fileURLWithPath: arguments[1], isDirectory: true)
let half = arguments.count > 2 ? arguments[2] != "fp32" : true
let blocks = arguments.count > 3 ? arguments[3].split(separator: ",").map { Int($0)! } : [32, 256, 1024]
let lengths = arguments.count > 4 ? arguments[4].split(separator: ",").map { Int($0)! } : [3000, 12000, 50000]
let repetitions = arguments.count > 5 ? Int(arguments[5])! : 5
func source(_ name: String) -> String {
    try! String(contentsOf: directory.appendingPathComponent(name), encoding: .utf8)
}
func constant(_ name: String) -> Int {
    let line = source("metal.rs").components(separatedBy: "\n").first { $0.contains("pub const \(name): u32 =") }!
    return Int(line.components(separatedBy: "=")[1].trimmingCharacters(in: CharacterSet(charactersIn: " ;")))!
}
let tileRows = constant("PREFILL_ATTENTION_BLOCK_ROWS"), chunk = constant("PREFILL_ATTENTION_BLOCK_KEYS")
let device = MTLCreateSystemDefaultDevice()!
let queue = device.makeCommandQueue()!
let legacy = try! device.makeLibrary(source: source("residual_rms.metal") + "\n" + source("prefill.metal"), options: nil)
let defines = "#define LWIE_PREFILL_ATTENTION_BLOCK_ROWS \(tileRows)\n#define LWIE_PREFILL_ATTENTION_BLOCK_KEYS \(chunk)\n"
let blockLibrary = try! device.makeLibrary(source: defines + source("prefill_attention_block.metal"), options: nil)
func pipeline(_ library: MTLLibrary, _ name: String) -> MTLComputePipelineState {
    try! device.makeComputePipelineState(function: library.makeFunction(name: name)!)
}
let suffix = half ? "_half" : ""
let single = pipeline(legacy, "lwie_prefill_attention" + suffix)
let pair = pipeline(legacy, "lwie_prefill_attention_pair" + suffix)
let block = pipeline(blockLibrary, "lwie_prefill_attention_block" + suffix)

let element = half ? 2 : 4
let capacity = lengths.max()! + 8
let maxBlock = blocks.max()!
func buffer(_ bytes: Int) -> MTLBuffer { device.makeBuffer(length: bytes, options: .storageModeShared)! }
let qkv = buffer(maxBlock * 8192 * 4), out = buffer(maxBlock * 4096 * 4)
let keys = buffer(capacity * 1024 * element), values = buffer(capacity * 1024 * element)
var rng: UInt32 = 7
func random() -> Float {
    rng = rng &* 1664525 &+ 1013904223
    return Float(rng >> 8) / Float(1 << 24) - 0.5
}
let q = qkv.contents().assumingMemoryBound(to: Float.self)
for i in 0..<(maxBlock * 8192) { q[i] = random() * 8 }
for b in [keys, values] {
    if half {
        let p = b.contents().assumingMemoryBound(to: Float16.self)
        for i in 0..<(capacity * 1024) { p[i] = Float16(random()) }
    } else {
        let p = b.contents().assumingMemoryBound(to: Float.self)
        for i in 0..<(capacity * 1024) { p[i] = random() }
    }
}

func time(_ state: MTLComputePipelineState, groups: Int, first: Int, n: Int, isBlock: Bool) -> Double {
    let command = queue.makeCommandBuffer()!
    let e = command.makeComputeCommandEncoder()!
    e.setComputePipelineState(state)
    for (i, b) in [qkv, keys, values, out].enumerated() { e.setBuffer(b, offset: 0, index: i) }
    if isBlock {
        var p: (UInt32, UInt32) = (UInt32(first), UInt32(n))
        e.setBytes(&p, length: 8, index: 4)
    } else {
        var f = UInt32(first)
        e.setBytes(&f, length: 4, index: 4)
    }
    e.dispatchThreadgroups(MTLSize(width: groups, height: 1, depth: 1), threadsPerThreadgroup: MTLSize(width: 128, height: 1, depth: 1))
    e.endEncoding()
    command.commit()
    command.waitUntilCompleted()
    precondition(command.status == .completed)
    return (command.gpuEndTime - command.gpuStartTime) * 1000
}

func measure(_ run: () -> Double, _ count: Int) -> (Double, Double, Double) {
    _ = run()
    let samples = (0..<count).map { _ in run() }.sorted()
    return (samples[samples.count / 2], samples.first!, samples.last!)
}

print("cache=\(half ? "FP16" : "FP32") rows=\(tileRows) keys=\(chunk) repetitions=\(repetitions)")
print("N\tL\ttoday_ms\t(min-max)\tblock_ms\t(min-max)\tspeedup\ttable_GB/s_today\ttable_GB/s_block\tTMAC/s_today\tTMAC/s_block")
for length in lengths {
    for n in blocks where n <= length {
        let first = length - n
        // Keys every position sees, summed over the block, times 16 heads and
        // 256 multiply-adds for the score plus 256 for the value sum.
        let macs = Double((0..<n).reduce(0) { $0 + first + $1 + 1 }) * 16 * 512
        // The table the block reads, K and V of 4 heads: once if read once.
        let table = Double(length) * 4 * 512 * Double(element)
        let paired = n >= 32
        let today = measure({ time(paired ? pair : single, groups: paired ? 2 * n : 4 * n, first: first, n: n, isBlock: false) },
                            max(1, min(repetitions, length * n > 20_000_000 ? 3 : repetitions)))
        let mine = measure({ time(block, groups: 4 * ((n + tileRows - 1) / tileRows), first: first, n: n, isBlock: true) },
                           repetitions)
        print(String(format: "%d\t%d\t%.3f\t(%.3f-%.3f)\t%.3f\t(%.3f-%.3f)\t%.1fx\t%.1f\t%.1f\t%.2f\t%.2f",
                     n, length, today.0, today.1, today.2, mine.0, mine.1, mine.2, today.0 / mine.0,
                     table / today.0 / 1e6, table / mine.0 / 1e6, macs / today.0 / 1e9, macs / mine.0 / 1e9))
    }
}

import Foundation
import Metal

// GPU time per layer of the decode attention readers on synthetic caches.
// Run from the repository root, alone on the machine:
//   swift inference/tests/attention_chunked_timing_metal.swift inference/src legacy
//   swift inference/tests/attention_chunked_timing_metal.swift inference/src chunked
//   swift inference/tests/attention_chunked_timing_metal.swift inference/src chunked 64 1,2,4,8
// With a list of row counts, n rows at positions L, ..., L + n - 1 run in one
// launch over L cached positions, for L = 13 and 3,000.
// Each sample is one command buffer that runs the reader over eight separate
// layer caches, as decoding does once per token, timed by the command
// buffer's GPU start and end; the figure is that time divided by eight.
// Eight caches of 3,000 positions exceed the system-level cache, so K/V
// comes from DRAM as it does between layers.
// Optimized builds drop precondition messages; report and exit instead.
func check(_ condition: Bool, _ message: @autoclosure () -> String = "check failed") {
    if !condition { print(message()); fflush(stdout); exit(1) }
}
setvbuf(stdout, nil, _IOLBF, 0)
let directory = URL(fileURLWithPath: CommandLine.arguments[1], isDirectory: true)
let mode = CommandLine.arguments.count > 2 ? CommandLine.arguments[2] : "legacy"
let device = MTLCreateSystemDefaultDevice()!
let queue = device.makeCommandQueue()!
func source(_ name: String) -> String {
    try! String(contentsOf: directory.appendingPathComponent(name), encoding: .utf8)
}

let layers = 8
let capacity = 6000
let samples = 25
func buffer(_ bytes: Int) -> MTLBuffer { device.makeBuffer(length: bytes, options: .storageModeShared)! }
let query = buffer(8 * 8192 * 4)
let output = buffer(4096 * 4 * 16)
let partials = buffer(8 * 16 * ((capacity + 31) / 32) * 260 * 4)
let floatCaches = (0..<(2 * layers)).map { _ in buffer(capacity * 1024 * 4) }
let halfCaches = (0..<(2 * layers)).map { _ in buffer(capacity * 1024 * 2) }
var rng: UInt32 = 12345
func next() -> Float {
    rng = rng &* 1664525 &+ 1013904223
    return (Float(rng >> 8) / Float(1 << 24) - 0.5)
}
let q = query.contents().assumingMemoryBound(to: Float.self)
for i in 0..<(8 * 8192) { q[i] = next() * 2 }
for (f, h) in zip(floatCaches, halfCaches) {
    let fp = f.contents().assumingMemoryBound(to: Float.self)
    let hp = h.contents().assumingMemoryBound(to: Float16.self)
    for i in 0..<(capacity * 1024) {
        let v = next()
        fp[i] = v
        hp[i] = Float16(v)
    }
}

// Copies of a legacy reader launched on 4 * copies groups: copy c of the
// grid reads K/V head (group % 4) and writes its own output slice.
func widened(_ text: String, _ entry: String) -> String {
    let marker = "kernel void \(entry)("
    let parts = text.components(separatedBy: marker)
    check(parts.count == 2, "missing \(entry)")
    var kernel = parts[1].replacingOccurrences(of: "uint group [[threadgroup_position_in_grid]]",
                                                with: "uint grid_group [[threadgroup_position_in_grid]]")
    let open = kernel.range(of: ") {")!
    kernel.replaceSubrange(open, with: ") {\n    const uint group = grid_group % 4; output += (grid_group / 4) * 4096;\n")
    return "kernel void \(entry)_wide(" + kernel
}

struct Stats { let median: Double; let min: Double; let max: Double }
func stats(_ xs: [Double]) -> Stats {
    let s = xs.sorted()
    return Stats(median: s[s.count / 2], min: s[0], max: s[s.count - 1])
}
func fmt(_ s: Stats) -> String {
    String(format: "median %8.2f us  min %8.2f  max %8.2f", s.median, s.min, s.max)
}

// encode(encoder, layer) issues one layer's dispatches.
// The first measurement of a run also waits for the GPU clock to rise.
var warmups = 40
func time(_ encode: (MTLComputeCommandEncoder, Int) -> Void) -> Stats {
    var result: [Double] = []
    let warm = warmups
    warmups = 3
    for sample in 0..<(samples + warm) {
        let command = queue.makeCommandBuffer()!
        let encoder = command.makeComputeCommandEncoder()!
        for layer in 0..<layers { encode(encoder, layer) }
        encoder.endEncoding()
        command.commit()
        command.waitUntilCompleted()
        check(command.status == .completed, "\(String(describing: command.error))")
        if sample >= warm { result.append((command.gpuEndTime - command.gpuStartTime) * 1e6 / Double(layers)) }
    }
    return stats(result)
}

func caches(_ half: Bool, _ layer: Int) -> (MTLBuffer, MTLBuffer) {
    half ? (halfCaches[2 * layer], halfCaches[2 * layer + 1])
         : (floatCaches[2 * layer], floatCaches[2 * layer + 1])
}

if mode == "legacy" {
    let base = source("attention_step.metal") + "\n" + source("attention_shared.metal") + "\n" + source("attention_fp16.metal")
    let extra = widened(source("attention_shared.metal"), "lwie_attention_shared") + "\n" +
        widened(source("attention_fp16.metal"), "lwie_attention_shared_f16")
    let library = try! device.makeLibrary(source: base + "\n" + extra, options: nil)
    func pipeline(_ name: String) -> MTLComputePipelineState {
        try! device.makeComputePipelineState(function: library.makeFunction(name: name)!)
    }
    for tokens in [13, 3000] {
        var count = UInt32(tokens)
        for (name, half) in [("lwie_attention_step", false), ("lwie_attention_step_f16", true),
                             ("lwie_attention_shared", false), ("lwie_attention_shared_f16", true)] {
            let p = pipeline(name)
            let s = time { e, layer in
                let (k, v) = caches(half, layer)
                e.setComputePipelineState(p)
                e.setBuffer(query, offset: 0, index: 0); e.setBuffer(k, offset: 0, index: 1)
                e.setBuffer(v, offset: 0, index: 2); e.setBuffer(output, offset: 0, index: 3)
                e.setBytes(&count, length: 4, index: 4)
                e.dispatchThreadgroups(MTLSize(width: 4, height: 1, depth: 1),
                                       threadsPerThreadgroup: MTLSize(width: 128, height: 1, depth: 1))
            }
            print("L=\(tokens) \(name.padding(toLength: 30, withPad: " ", startingAt: 0)) groups=4   \(fmt(s))")
        }
        if tokens != 3000 { continue }
        for (name, half) in [("lwie_attention_shared_wide", false), ("lwie_attention_shared_f16_wide", true)] {
            let p = pipeline(name)
            for groups in [4, 16, 64] {
                let s = time { e, layer in
                    let (k, v) = caches(half, layer)
                    e.setComputePipelineState(p)
                    e.setBuffer(query, offset: 0, index: 0); e.setBuffer(k, offset: 0, index: 1)
                    e.setBuffer(v, offset: 0, index: 2); e.setBuffer(output, offset: 0, index: 3)
                    e.setBytes(&count, length: 4, index: 4)
                    e.dispatchThreadgroups(MTLSize(width: groups, height: 1, depth: 1),
                                           threadsPerThreadgroup: MTLSize(width: 128, height: 1, depth: 1))
                }
                print("L=\(tokens) \(name.padding(toLength: 30, withPad: " ", startingAt: 0)) groups=\(groups) \(groups < 10 ? "  " : groups < 100 ? " " : "")\(fmt(s))")
            }
        }
    }
} else {
    // Chunked kernels at each candidate chunk size. A and B are timed together.
    let chunks = CommandLine.arguments.count > 3
        ? CommandLine.arguments[3].split(separator: ",").map { Int($0)! } : [32, 64, 128]
    let rowCounts = CommandLine.arguments.count > 4
        ? CommandLine.arguments[4].split(separator: ",").map { Int($0)! } : [1]
    let multi = CommandLine.arguments.count > 4
    let lengths = multi ? [13, 3000] : [13, 64, 65, 1000, 3000, 6000]
    for chunk in chunks {
        let text = "#define LWIE_ATTENTION_CHUNK \(chunk)\n" + source("attention_chunked.metal")
        let library = try! device.makeLibrary(source: text, options: nil)
        let merge = try! device.makeComputePipelineState(function: library.makeFunction(name: "lwie_attention_merge")!)
        for (name, half) in [("lwie_attention_chunks", false), ("lwie_attention_chunks_f16", true)] {
            let p = try! device.makeComputePipelineState(function: library.makeFunction(name: name)!)
            for length in lengths { for rows in rowCounts {
                // Multi-row: `length` cached positions before the block.
                let tokens = multi ? length + 1 : length
                var params: (UInt32, UInt32) = (UInt32(tokens), UInt32(rows))
                let groups = rows * ((tokens + rows - 1 + chunk - 1) / chunk)
                let s = time { e, layer in
                    let (k, v) = caches(half, layer)
                    e.setComputePipelineState(p)
                    e.setBuffer(query, offset: 0, index: 0); e.setBuffer(k, offset: 0, index: 1)
                    e.setBuffer(v, offset: 0, index: 2); e.setBuffer(output, offset: 0, index: 3)
                    e.setBuffer(partials, offset: 0, index: 4)
                    e.setBytes(&params, length: 8, index: 5)
                    e.dispatchThreadgroups(MTLSize(width: groups * 4, height: 1, depth: 1),
                                           threadsPerThreadgroup: MTLSize(width: 128, height: 1, depth: 1))
                    if groups > rows {
                        e.setComputePipelineState(merge)
                        e.setBuffer(query, offset: 0, index: 0); e.setBuffer(partials, offset: 0, index: 1)
                        e.setBuffer(output, offset: 0, index: 2)
                        e.setBytes(&params, length: 8, index: 3)
                        e.dispatchThreadgroups(MTLSize(width: rows * 16, height: 1, depth: 1),
                                               threadsPerThreadgroup: MTLSize(width: 64, height: 1, depth: 1))
                    }
                }
                let shape = multi ? "cached=\(length) n=\(rows)" : "L=\(tokens)"
                print("C=\(chunk) \(shape) \(name.padding(toLength: 26, withPad: " ", startingAt: 0)) \(fmt(s))")
            } }
        }
    }
}

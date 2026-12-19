import Foundation
import Metal

// GPU time per layer of the decode attention readers on synthetic FP16
// caches: today's chunked reader (kernels A and B) against the matrix reader
// (src/attention_matrix.metal), for lanes of n rows at positions L, ...,
// L + n - 1 over L cached positions. Run from the repository root, alone on
// the machine:
//   swiftc -O inference/tests/attention_matrix_timing_metal.swift -o /tmp/amt
//   /tmp/amt inference/src [lengths] [rows] [spans] [splits]
// Defaults: lengths 3000,12000,50000; rows 1,2,4,8; spans 512; splits 0.
// Each sample is one command buffer that runs the reader over eight separate
// layer caches, as decoding does once per token, timed by the command
// buffer's GPU start and end; the figure is that time divided by eight.
// "GB/s" counts the K and V of the 4 heads for L + n positions once; "TMAC/s"
// counts 16 heads x 512 multiply-adds per visible key and row.
func check(_ condition: Bool, _ message: @autoclosure () -> String = "check failed") {
    if !condition { print(message()); fflush(stdout); exit(1) }
}
setvbuf(stdout, nil, _IOLBF, 0)
let arguments = CommandLine.arguments
let directory = URL(fileURLWithPath: arguments[1], isDirectory: true)
func list(_ index: Int, _ fallback: [Int]) -> [Int] {
    arguments.count > index ? arguments[index].split(separator: ",").map { Int($0)! } : fallback
}
let lengths = list(2, [3000, 12000, 50000]), rowCounts = list(3, [1, 2, 4, 8])
let spans = list(4, [512]), splits = list(5, [0])
func source(_ name: String) -> String {
    try! String(contentsOf: directory.appendingPathComponent(name), encoding: .utf8)
}
let device = MTLCreateSystemDefaultDevice()!
let queue = device.makeCommandQueue()!
func pipeline(_ library: MTLLibrary, _ name: String) -> MTLComputePipelineState {
    try! device.makeComputePipelineState(function: library.makeFunction(name: name)!)
}

let chunk = 64
let layers = 8
let capacity = lengths.max()! + rowCounts.max()!
let samples = 15
func buffer(_ bytes: Int) -> MTLBuffer { device.makeBuffer(length: bytes, options: .storageModeShared)! }
let query = buffer(8 * 8192 * 4)
let output = buffer(8 * 4096 * 4)
let partials = buffer(8 * 16 * ((capacity + chunk - 1) / chunk) * 260 * 4)
let caches = (0..<(2 * layers)).map { _ in buffer(capacity * 1024 * 2) }
var rng: UInt32 = 12345
func next() -> Float {
    rng = rng &* 1664525 &+ 1013904223
    return (Float(rng >> 8) / Float(1 << 24) - 0.5)
}
let q = query.contents().assumingMemoryBound(to: Float.self)
for i in 0..<(8 * 8192) { q[i] = next() * 4 }
for c in caches {
    let hp = c.contents().assumingMemoryBound(to: Float16.self)
    for i in 0..<(capacity * 1024) { hp[i] = Float16(next()) }
}

struct Stats { let median: Double; let min: Double; let max: Double }
func stats(_ xs: [Double]) -> Stats {
    let s = xs.sorted()
    return Stats(median: s[s.count / 2], min: s[0], max: s[s.count - 1])
}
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

func dispatch(_ e: MTLComputeCommandEncoder, _ p: MTLComputePipelineState, _ buffers: [MTLBuffer], _ params: inout (UInt32, UInt32), _ groups: Int, _ threads: Int) {
    e.setComputePipelineState(p)
    for (i, b) in buffers.enumerated() { e.setBuffer(b, offset: 0, index: i) }
    e.setBytes(&params, length: 8, index: buffers.count)
    e.dispatchThreadgroups(MTLSize(width: groups, height: 1, depth: 1),
                           threadsPerThreadgroup: MTLSize(width: threads, height: 1, depth: 1))
}

let chunkedLibrary = try! device.makeLibrary(source: "#define LWIE_ATTENTION_CHUNK \(chunk)\n" + source("attention_chunked.metal"), options: nil)
let chunkedA = pipeline(chunkedLibrary, "lwie_attention_chunks_f16")
let chunkedB = pipeline(chunkedLibrary, "lwie_attention_merge")
struct Matrix { let span: Int; let split: Int; let a: [MTLComputePipelineState]; let b: MTLComputePipelineState }
let matrices: [Matrix] = spans.flatMap { span in splits.map { split in
    let text = "#define LWIE_ATTENTION_SPAN \(span)\n#define LWIE_ATTENTION_MATRIX_SPLIT \(split)\n" + source("attention_matrix.metal")
    let library: MTLLibrary
    do { library = try device.makeLibrary(source: text, options: nil) } catch { print("does not compile: \(error)"); exit(1) }
    return Matrix(span: span, split: split, a: [8, 16, 32].map { pipeline(library, "lwie_attention_matrix_\($0)") },
                  b: pipeline(library, "lwie_attention_matrix_merge"))
} }

func report(_ name: String, _ length: Int, _ rows: Int, _ s: Stats) {
    let bytes = Double(length + rows) * 4 * 256 * 2 * 2
    var macs = 0.0
    for r in 0..<rows { macs += Double(length + r + 1) * 16 * 512 }
    print(String(format: "L=%6d n=%d %-24@ median %8.1f us  min %8.1f  max %8.1f  %6.1f GB/s  %5.2f TMAC/s",
                 length, rows, name, s.median, s.min, s.max, bytes / s.median / 1e3, macs / s.median / 1e6))
}

for length in lengths {
    for rows in rowCounts {
        var params: (UInt32, UInt32) = (UInt32(length + 1), UInt32(rows))
        let chunks = (length + rows + chunk - 1) / chunk
        let old = time { e, layer in
            let (k, v) = (caches[2 * layer], caches[2 * layer + 1])
            dispatch(e, chunkedA, [query, k, v, output, partials], &params, rows * chunks * 4, 128)
            if chunks > 1 { dispatch(e, chunkedB, [query, partials, output], &params, rows * 16, 64) }
        }
        report("chunked", length, rows, old)
        for m in matrices {
            let count = (length + rows + m.span - 1) / m.span
            let pick = rows <= 2 ? 0 : rows <= 4 ? 1 : 2
            let s = time { e, layer in
                let (k, v) = (caches[2 * layer], caches[2 * layer + 1])
                dispatch(e, m.a[pick], [query, k, v, output, partials], &params, count * 4, 128)
                if count > 1 { dispatch(e, m.b, [query, partials, output], &params, rows * 16, 64) }
            }
            report("matrix span=\(m.span) split=\(m.split)", length, rows, s)
        }
    }
}

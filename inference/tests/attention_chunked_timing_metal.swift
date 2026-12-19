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
// Long contexts: LWIE_FIXTURE_CAPACITY=N sizes the caches (default 6,000),
// LWIE_FIXTURE_LENGTHS=a,b,... replaces the context lengths, and
// LWIE_FIXTURE_HALF=1 fills and times only the FP16 caches. In chunked mode
// it then also times kernel A and kernel B alone, and a plain read of the
// same K/V bytes (`stream`) as the rate the bus gives this access.
// LWIE_FIXTURE_PROBES=NO_SCORES and/or NO_VALUES remove the score or the
// value half of kernel A, to see which one bounds it. LWIE_FIXTURE_SPLIT=1
// also runs the split reader on the same inputs, counts its outputs that
// differ in any bit from the reader's, and times it.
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
let environment = ProcessInfo.processInfo.environment
let capacity = Int(environment["LWIE_FIXTURE_CAPACITY"] ?? "6000")!
let halfOnly = environment["LWIE_FIXTURE_HALF"] == "1"
let splitToo = environment["LWIE_FIXTURE_SPLIT"] == "1"
let lengthOverride = environment["LWIE_FIXTURE_LENGTHS"].map { $0.split(separator: ",").map { Int($0)! } }
let samples = 25
func buffer(_ bytes: Int) -> MTLBuffer { device.makeBuffer(length: bytes, options: .storageModeShared)! }
let query = buffer(8 * 8192 * 4)
let output = buffer(4096 * 4 * 16)
let partials = buffer(8 * 16 * ((capacity + 31) / 32) * 260 * 4)
let floatCaches = halfOnly ? [] : (0..<(2 * layers)).map { _ in buffer(capacity * 1024 * 4) }
let halfCaches = (0..<(2 * layers)).map { _ in buffer(capacity * 1024 * 2) }
var rng: UInt32 = 12345
func next() -> Float {
    rng = rng &* 1664525 &+ 1013904223
    return (Float(rng >> 8) / Float(1 << 24) - 0.5)
}
let q = query.contents().assumingMemoryBound(to: Float.self)
for i in 0..<(8 * 8192) { q[i] = next() * 2 }
for (index, h) in halfCaches.enumerated() {
    let fp = halfOnly ? nil : floatCaches[index].contents().assumingMemoryBound(to: Float.self)
    let hp = h.contents().assumingMemoryBound(to: Float16.self)
    for i in 0..<(capacity * 1024) {
        let v = next()
        fp?[i] = v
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
    let lengths = lengthOverride ?? (multi ? [13, 3000] : [13, 64, 65, 1000, 3000, 6000])
    for chunk in chunks {
        // LWIE_FIXTURE_PROBES=NO_SCORES,NO_VALUES defines the reader's diagnostic macros.
        let probes = (environment["LWIE_FIXTURE_PROBES"] ?? "").split(separator: ",")
            .map { "#define LWIE_ATTENTION_PROBE_\($0)\n" }.joined()
        let text = probes + "#define LWIE_ATTENTION_CHUNK \(chunk)\n" + source("attention_chunked.metal")
        let library = try! device.makeLibrary(source: text, options: nil)
        let merge = try! device.makeComputePipelineState(function: library.makeFunction(name: "lwie_attention_merge")!)
        let mergeSplit = try! device.makeComputePipelineState(function: library.makeFunction(name: "lwie_attention_merge_split")!)
        let streamSource = """
        #include <metal_stdlib>
        using namespace metal;
        kernel void stream_kv(device const half4 *k [[buffer(0)]], device const half4 *v [[buffer(1)]],
                              device float *out [[buffer(2)]], constant uint &tokens [[buffer(3)]],
                              uint i [[thread_position_in_grid]]) {
            const uint n = tokens * 1024 / 8;
            if (i >= n) return;
            const half4 a = k[2 * i] + k[2 * i + 1], b = v[2 * i] + v[2 * i + 1];
            const float s = float(a.x + a.y + a.z + a.w + b.x + b.y + b.z + b.w);
            if (s == float(tokens) + 0.25f) out[i % 4096] = s;  // never true; keeps the loads
        }
        """
        let stream = try! device.makeComputePipelineState(function:
            device.makeLibrary(source: streamSource, options: nil).makeFunction(name: "stream_kv")!)
        for (name, half) in [("lwie_attention_chunks", false), ("lwie_attention_chunks_f16", true)] where half || !halfOnly {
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
                if splitToo {
                    // The split reader on the same inputs: bit-identity of every
                    // output row against the reader above, then its time.
                    let ps = try! device.makeComputePipelineState(function:
                        library.makeFunction(name: name.replacingOccurrences(of: "chunks", with: "chunks_split"))!)
                    let encodeOld = { (e: MTLComputeCommandEncoder, layer: Int) in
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
                    let encodeA = { (e: MTLComputeCommandEncoder, layer: Int) in
                        let (k, v) = caches(half, layer)
                        e.setComputePipelineState(ps)
                        e.setBuffer(query, offset: 0, index: 0); e.setBuffer(k, offset: 0, index: 1)
                        e.setBuffer(v, offset: 0, index: 2); e.setBuffer(output, offset: 0, index: 3)
                        e.setBuffer(partials, offset: 0, index: 4)
                        e.setBytes(&params, length: 8, index: 5)
                        e.dispatchThreadgroups(MTLSize(width: groups * 4, height: 1, depth: 1),
                                               threadsPerThreadgroup: MTLSize(width: 128, height: 1, depth: 1))
                    }
                    let encodeB = { (e: MTLComputeCommandEncoder, layer: Int) in
                        if groups > rows {
                            e.setComputePipelineState(mergeSplit)
                            e.setBuffer(query, offset: 0, index: 0); e.setBuffer(partials, offset: 0, index: 1)
                            e.setBuffer(output, offset: 0, index: 2)
                            e.setBytes(&params, length: 8, index: 3)
                            e.dispatchThreadgroups(MTLSize(width: rows * 16 * 4, height: 1, depth: 1),
                                                   threadsPerThreadgroup: MTLSize(width: 64, height: 1, depth: 1))
                        }
                    }
                    func once(_ encode: (MTLComputeCommandEncoder, Int) -> Void) -> [UInt32] {
                        let o = output.contents().assumingMemoryBound(to: UInt32.self)
                        for i in 0..<(rows * 4096) { o[i] = 0x7fc00001 }
                        let command = queue.makeCommandBuffer()!
                        let e = command.makeComputeCommandEncoder()!
                        encode(e, 0)
                        e.endEncoding(); command.commit(); command.waitUntilCompleted()
                        return Array(UnsafeBufferPointer(start: o, count: rows * 4096))
                    }
                    let old = once(encodeOld)
                    let new = once { e, layer in encodeA(e, layer); encodeB(e, layer) }
                    let differ = zip(old, new).filter { $0 != $1 }.count
                    let st = time { e, layer in encodeA(e, layer); encodeB(e, layer) }
                    let sa = time(encodeA)
                    let sb = time(encodeB)
                    let bytes = Double((tokens + rows - 1) * 1024 * 2 * (half ? 2 : 4))
                    print("C=\(chunk) \(shape) split A'+B'     \(fmt(st))  (\(String(format: "%.1f", bytes / st.median / 1e3)) GB/s of K+V) outputs differing from the old reader: \(differ) of \(rows * 4096)")
                    print("C=\(chunk) \(shape) split A' alone  \(fmt(sa))")
                    print("C=\(chunk) \(shape) split B' alone  \(fmt(sb))")
                }
                if halfOnly && groups > rows {
                    let onlyA = time { e, layer in
                        let (k, v) = caches(half, layer)
                        e.setComputePipelineState(p)
                        e.setBuffer(query, offset: 0, index: 0); e.setBuffer(k, offset: 0, index: 1)
                        e.setBuffer(v, offset: 0, index: 2); e.setBuffer(output, offset: 0, index: 3)
                        e.setBuffer(partials, offset: 0, index: 4)
                        e.setBytes(&params, length: 8, index: 5)
                        e.dispatchThreadgroups(MTLSize(width: groups * 4, height: 1, depth: 1),
                                               threadsPerThreadgroup: MTLSize(width: 128, height: 1, depth: 1))
                    }
                    let onlyB = time { e, layer in
                        e.setComputePipelineState(merge)
                        e.setBuffer(query, offset: 0, index: 0); e.setBuffer(partials, offset: 0, index: 1)
                        e.setBuffer(output, offset: 0, index: 2)
                        e.setBytes(&params, length: 8, index: 3)
                        e.dispatchThreadgroups(MTLSize(width: rows * 16, height: 1, depth: 1),
                                               threadsPerThreadgroup: MTLSize(width: 64, height: 1, depth: 1))
                    }
                    var count = UInt32(tokens + rows - 1)
                    let read = time { e, layer in
                        let (k, v) = caches(half, layer)
                        e.setComputePipelineState(stream)
                        e.setBuffer(k, offset: 0, index: 0); e.setBuffer(v, offset: 0, index: 1)
                        e.setBuffer(output, offset: 0, index: 2); e.setBytes(&count, length: 4, index: 3)
                        e.dispatchThreadgroups(MTLSize(width: (Int(count) * 1024 / 8 + 255) / 256, height: 1, depth: 1),
                                               threadsPerThreadgroup: MTLSize(width: 256, height: 1, depth: 1))
                    }
                    let bytes = Double((tokens + rows - 1) * 1024 * 2 * 2)
                    print("C=\(chunk) \(shape) kernel A alone \(fmt(onlyA))  (\(String(format: "%.1f", bytes / onlyA.median / 1e3)) GB/s of K+V)")
                    print("C=\(chunk) \(shape) kernel B alone \(fmt(onlyB))")
                    print("C=\(chunk) \(shape) stream K+V     \(fmt(read))  (\(String(format: "%.1f", bytes / read.median / 1e3)) GB/s)")
                }
            } }
        }
    }
}

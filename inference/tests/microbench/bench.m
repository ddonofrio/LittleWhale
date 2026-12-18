// CPU/GPU sharing microbenchmarks for this Mac mini M5 Pro (tests A1, A1b, A2
// and E of .build/lwie/reports/R4-chip-inventory.md, section 7).
//
//   bench probe            facts: CTR_EL0, SVL, Metal device limits
//   bench gpu              the GPU stream alone, width 1 against width 8
//   bench a1  | a1b        CPU streaming threads beside the width-1 | width-8 stream
//   bench ctl              control for A1/A1b: CPU threads that compute without memory
//   bench a2               L2-resident CPU loops (NEON, SME) beside the stream
//   bench e                helper-thread wake latency, GPU idle and busy
//
// The GPU stream is the engine's own exact multi-position Q8_0 kernel,
// lwie_spec_down from inference/src/spec_q8.metal (path in LWIE_SPEC_METAL),
// over a synthetic 4 GiB weight buffer in the engine's tiled plane layout:
// width 1 is the shape the engine uses for one position (R2 H0, 4 SIMD
// groups), width 8 the one it uses for a pass of 8 positions (R4 H1, 8 SIMD
// groups, G2), which is bound by arithmetic issue, not by the read.
// No model is loaded. Every CPU loop is hand-written assembly (*.S).

#import <Foundation/Foundation.h>
#import <Metal/Metal.h>
#include <dispatch/dispatch.h>
#include <mach/mach.h>
#include <mach/mach_time.h>
#include <mach/thread_policy.h>
#include <os/os_sync_wait_on_address.h>
#include <pthread.h>
#include <stdatomic.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/mman.h>
#include <sys/sysctl.h>
#include <unistd.h>

uint64_t lwie_read_neon(const void *base, size_t bytes, size_t passes);
uint64_t lwie_read_sme(const void *base, size_t bytes, size_t passes);
uint64_t lwie_svl_bytes(void);
uint64_t lwie_wait_wfe(const uint64_t *addr, uint64_t target);
uint64_t lwie_wait_poll(const uint64_t *addr, uint64_t target);
void lwie_spin_alu(size_t iterations);

// ---------------------------------------------------------------- utilities

static mach_timebase_info_data_t g_tb;
static double ticks_ns(uint64_t t) { return (double)t * g_tb.numer / g_tb.denom; }
static double now_s(void) { return ticks_ns(mach_absolute_time()) * 1e-9; }

// Logical CPU to cluster, from ioreg (R4, section 1): 0-4 and 5-9 are the two
// Performance clusters, 10-14 the Super cluster.
enum { P0, P1, SUPER, NCLUSTER };
static const char *CLUSTER_NAME[NCLUSTER] = {"P0", "P1", "S"};
static int cluster_of(size_t cpu) { return cpu < 5 ? P0 : cpu < 10 ? P1 : SUPER; }
static int current_cluster(void) {
    size_t cpu = 0;
    pthread_cpu_number_np(&cpu);
    return cluster_of(cpu);
}

static int cmp_double(const void *a, const void *b) {
    double x = *(const double *)a, y = *(const double *)b;
    return x < y ? -1 : x > y;
}
static double quantile(double *v, size_t n, double q) {
    if (n == 0) return 0.0 / 0.0;
    qsort(v, n, sizeof *v, cmp_double);
    size_t i = (size_t)(q * (double)(n - 1) + 0.5);
    return v[i < n ? i : n - 1];
}
static double median(const double *src, size_t n) {
    double tmp[n ? n : 1];
    memcpy(tmp, src, n * sizeof *src);
    return quantile(tmp, n, 0.5);
}
static double minimum(const double *v, size_t n) {
    double m = v[0];
    for (size_t i = 1; i < n; i++) if (v[i] < m) m = v[i];
    return m;
}
static double maximum(const double *v, size_t n) {
    double m = v[0];
    for (size_t i = 1; i < n; i++) if (v[i] > m) m = v[i];
    return m;
}

// Page-aligned anonymous memory (16 KiB pages), written once so that every
// page is resident before any timing.
static uint8_t *alloc_buffer(size_t bytes, uint64_t seed) {
    void *p = mmap(NULL, bytes, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANON, -1, 0);
    if (p == MAP_FAILED) { perror("mmap"); exit(1); }
    uint64_t *w = p, x = seed | 1;
    for (size_t i = 0; i < bytes / 8; i++) {
        x ^= x << 13; x ^= x >> 7; x ^= x << 17;
        w[i] = x;
    }
    return p;
}

static void set_qos_self(void) { pthread_set_qos_class_self_np(QOS_CLASS_USER_INTERACTIVE, 0); }

static pthread_t spawn(void *(*fn)(void *), void *arg) {
    pthread_attr_t attr;
    pthread_attr_init(&attr);
    pthread_attr_set_qos_class_np(&attr, QOS_CLASS_USER_INTERACTIVE, 0);
    pthread_t t;
    if (pthread_create(&t, &attr, fn, arg)) { perror("pthread_create"); exit(1); }
    pthread_attr_destroy(&attr);
    return t;
}

// ---------------------------------------------------------------- GPU stream

typedef struct { uint32_t rows, blocks, x_stride, y_stride; } SpecParams;

typedef struct {
    id<MTLDevice> dev;
    id<MTLCommandQueue> queue;
    id<MTLComputePipelineState> pso[2];   // [0] width 1, [1] width 8
    uint32_t threads[2], rows_per_group[2];
    id<MTLBuffer> w, x, y;
    SpecParams params;
    double bytes_per_pass;
} Gpu;

static Gpu g_gpu;
static const uint32_t BLOCKS = 128;                  // 4096 inputs per row, as the hidden width
static const uint32_t ROWS = 986880;                 // 128 x 34 x ROWS = 4,294,901,760 bytes (4 GiB)
static const int WIDTH[2] = {1, 8};

static void gpu_init(void) {
    const char *path = getenv("LWIE_SPEC_METAL");
    if (!path) { fprintf(stderr, "set LWIE_SPEC_METAL to inference/src/spec_q8.metal\n"); exit(1); }
    NSError *err = nil;
    NSString *src = [NSString stringWithContentsOfFile:@(path) encoding:NSUTF8StringEncoding error:&err];
    if (!src) { fprintf(stderr, "cannot read %s\n", path); exit(1); }
    // The engine's instantiations (inference/src/spec_q8.rs, SHAPES, DownTile row):
    // width 1 = s(2, 0, 4, 1), width 8 = s(4, 1, 8, 2), template N = width / G.
    src = [src stringByAppendingString:
        @"template [[host_name(\"down_w1\")]] kernel void lwie_spec_down<1, 2, 0, 1>(LWIE_SPEC_ONE_ARGS);\n"
         "template [[host_name(\"down_w8\")]] kernel void lwie_spec_down<4, 4, 1, 2>(LWIE_SPEC_ONE_ARGS);\n"];
    Gpu *g = &g_gpu;
    g->dev = MTLCreateSystemDefaultDevice();
    g->queue = [g->dev newCommandQueue];
    id<MTLLibrary> lib = [g->dev newLibraryWithSource:src options:nil error:&err];
    if (!lib) { fprintf(stderr, "Metal compile: %s\n", err.localizedDescription.UTF8String); exit(1); }
    const char *names[2] = {"down_w1", "down_w8"};
    const uint32_t simds[2] = {4, 8}, rows_per_simd_slot[2] = {2, 4}, split[2] = {1, 2};
    for (int i = 0; i < 2; i++) {
        id<MTLFunction> f = [lib newFunctionWithName:@(names[i])];
        g->pso[i] = [g->dev newComputePipelineStateWithFunction:f error:&err];
        if (!g->pso[i]) { fprintf(stderr, "pipeline: %s\n", err.localizedDescription.UTF8String); exit(1); }
        g->threads[i] = simds[i] * 32;
        g->rows_per_group[i] = simds[i] / split[i] * rows_per_simd_slot[i];
    }
    const size_t wbytes = (size_t)ROWS * BLOCKS * 34;
    g->bytes_per_pass = (double)wbytes;
    g->w = [g->dev newBufferWithLength:wbytes options:MTLResourceStorageModeShared];
    if (!g->w) { fprintf(stderr, "cannot allocate the 4 GiB weight buffer\n"); exit(1); }
    uint8_t *w = g->w.contents;
    uint64_t *v = (uint64_t *)w, s = 0x9E3779B97F4A7C15ull;
    const size_t values = (size_t)ROWS * BLOCKS * 32;
    for (size_t i = 0; i < values / 8; i++) { s ^= s << 13; s ^= s >> 7; s ^= s << 17; v[i] = s; }
    uint16_t *scales = (uint16_t *)(w + values);
    for (size_t i = 0; i < (size_t)ROWS * BLOCKS; i++) scales[i] = 0x2C00 + (uint16_t)(i & 0xFF); // small halves
    g->x = [g->dev newBufferWithLength:8 * BLOCKS * 32 * sizeof(float) options:MTLResourceStorageModeShared];
    float *x = g->x.contents;
    for (size_t i = 0; i < 8 * BLOCKS * 32; i++) x[i] = (float)((int)(i * 2654435761u % 2001) - 1000) * 1e-3f;
    g->y = [g->dev newBufferWithLength:(size_t)8 * ROWS * sizeof(float) options:MTLResourceStorageModeShared];
    g->params = (SpecParams){ROWS, BLOCKS, BLOCKS * 32, ROWS};
}

// One command buffer of `passes` dispatches over the whole buffer. Returns its
// GPU time in seconds (GPUEndTime - GPUStartTime).
static double gpu_run(int wi, int passes) {
    Gpu *g = &g_gpu;
    @autoreleasepool {
        id<MTLCommandBuffer> cb = [g->queue commandBuffer];
        id<MTLComputeCommandEncoder> enc = [cb computeCommandEncoder];
        [enc setComputePipelineState:g->pso[wi]];
        [enc setBuffer:g->w offset:0 atIndex:0];
        [enc setBuffer:g->x offset:0 atIndex:1];
        [enc setBuffer:g->y offset:0 atIndex:2];
        [enc setBytes:&g->params length:sizeof g->params atIndex:3];
        MTLSize groups = MTLSizeMake(ROWS / g->rows_per_group[wi], 1, 1);
        MTLSize tpg = MTLSizeMake(g->threads[wi], 1, 1);
        for (int p = 0; p < passes; p++) [enc dispatchThreadgroups:groups threadsPerThreadgroup:tpg];
        [enc endEncoding];
        [cb commit];
        [cb waitUntilCompleted];
        if (cb.error) { fprintf(stderr, "GPU error: %s\n", cb.error.localizedDescription.UTF8String); exit(1); }
        return cb.GPUEndTime - cb.GPUStartTime;
    }
}
static double gpu_gbs(int wi, int passes, double s) { return passes * g_gpu.bytes_per_pass / s * 1e-9; }

// ---------------------------------------------------------------- CPU workers

enum { MODE_STREAM, MODE_L2_NEON, MODE_L2_SME, MODE_ALU };
static _Atomic int g_stop, g_measure, g_ready;

#define MAX_PASS_SAMPLES 400000
typedef struct {
    _Alignas(128) _Atomic uint64_t bytes;
    _Alignas(128) int mode;
    const uint8_t *base;
    size_t size, chunk, offset;
    uint64_t hist[NCLUSTER], migrations, checksum;
    int last;
    // L2 modes: per-pass rates (GB/s) of passes that began and ended in the same cluster.
    double *rate[NCLUSTER];
    size_t nrate[NCLUSTER];
    uint64_t moved_passes;
    pthread_t th;
} Worker;

static void *worker_main(void *arg) {
    Worker *w = arg;
    uint8_t *own = NULL;
    if (w->mode == MODE_L2_NEON || w->mode == MODE_L2_SME) {
        own = alloc_buffer(w->size, (uint64_t)(uintptr_t)w);
        w->base = own;
        w->chunk = w->size;
        w->offset = 0;
    }
    w->last = -1;
    atomic_fetch_add(&g_ready, 1);
    uint64_t cs = 0;
    size_t off = w->offset;
    while (!atomic_load_explicit(&g_stop, memory_order_relaxed)) {
        size_t cpu0 = 0, cpu1 = 0;
        pthread_cpu_number_np(&cpu0);
        uint64_t t0 = mach_absolute_time();
        if (w->mode == MODE_ALU) lwie_spin_alu(1 << 18);
        else if (w->mode == MODE_L2_SME) cs ^= lwie_read_sme(w->base, w->size, 1);
        else cs ^= lwie_read_neon(w->base + off, w->chunk, 1);
        uint64_t t1 = mach_absolute_time();
        pthread_cpu_number_np(&cpu1);
        if (atomic_load_explicit(&g_measure, memory_order_relaxed)) {
            int c0 = cluster_of(cpu0), c1 = cluster_of(cpu1);
            w->hist[c1]++;
            if (w->last >= 0 && w->last != c1) w->migrations++;
            w->last = c1;
            if (w->mode == MODE_L2_NEON || w->mode == MODE_L2_SME) {
                if (c0 == c1 && w->nrate[c0] < MAX_PASS_SAMPLES)
                    w->rate[c0][w->nrate[c0]++] = (double)w->chunk / ticks_ns(t1 - t0);
                else if (c0 != c1) w->moved_passes++;
            }
        }
        atomic_store_explicit(&w->bytes, atomic_load_explicit(&w->bytes, memory_order_relaxed) + w->chunk,
                              memory_order_relaxed);
        if (w->mode == MODE_STREAM) { off += w->chunk; if (off + w->chunk > w->size) off = 0; }
    }
    w->checksum = cs;
    if (own) munmap(own, w->size);
    return NULL;
}

static uint8_t *g_stream_buf;
static const size_t STREAM_BYTES = (size_t)2 << 30, STREAM_CHUNK = (size_t)4 << 20;

typedef struct {
    int n, mode;
    size_t sizes[16];
} WorkSpec;

typedef struct {
    double gpu_s, gpu_gbs, cpu_gbs, window_s;
    double thread_gbs[16];
    uint64_t hist[NCLUSTER], migrations, moved_passes;
    double pass_rate_med[16][NCLUSTER];   // L2 modes: per thread, median per-pass rate by cluster
    size_t pass_n[16][NCLUSTER];
} Trial;

// One trial: start the workers, let them run 50 ms, then measure either one
// GPU command buffer (passes > 0) or a CPU-only window of `window` seconds.
static Trial trial(const WorkSpec *ws, int wi, int passes, double window) {
    Trial r = {0};
    Worker *w = calloc(ws->n ? ws->n : 1, sizeof *w);
    atomic_store(&g_stop, 0);
    atomic_store(&g_measure, 0);
    atomic_store(&g_ready, 0);
    for (int i = 0; i < ws->n; i++) {
        w[i].mode = ws->mode;
        if (ws->mode == MODE_ALU) {
            // Registers only; no buffer.
        } else if (ws->mode == MODE_STREAM) {
            // Disjoint slices: no two threads ever read the same bytes, so no
            // thread can ride on lines another one just brought into a cache.
            const size_t slice = STREAM_BYTES / ws->n / STREAM_CHUNK * STREAM_CHUNK;
            w[i].base = g_stream_buf + slice * i;
            w[i].size = slice;
            w[i].chunk = STREAM_CHUNK;
            w[i].offset = 0;
        } else {
            w[i].size = ws->sizes[i];
            for (int c = 0; c < NCLUSTER; c++) w[i].rate[c] = malloc(MAX_PASS_SAMPLES * sizeof(double));
        }
        w[i].th = spawn(worker_main, &w[i]);
    }
    while (atomic_load(&g_ready) < ws->n) usleep(100);
    if (ws->n) usleep(50000);
    uint64_t b0[16];
    for (int i = 0; i < ws->n; i++) b0[i] = atomic_load(&w[i].bytes);
    double t0 = now_s();
    atomic_store(&g_measure, 1);
    if (passes > 0) {
        r.gpu_s = gpu_run(wi, passes);
        r.gpu_gbs = gpu_gbs(wi, passes, r.gpu_s);
    } else {
        usleep((useconds_t)(window * 1e6));
    }
    atomic_store(&g_measure, 0);
    double t1 = now_s();
    uint64_t b1[16];
    for (int i = 0; i < ws->n; i++) b1[i] = atomic_load(&w[i].bytes);
    atomic_store(&g_stop, 1);
    r.window_s = t1 - t0;
    for (int i = 0; i < ws->n; i++) {
        pthread_join(w[i].th, NULL);
        r.thread_gbs[i] = (double)(b1[i] - b0[i]) / r.window_s * 1e-9;
        r.cpu_gbs += r.thread_gbs[i];
        for (int c = 0; c < NCLUSTER; c++) r.hist[c] += w[i].hist[c];
        r.migrations += w[i].migrations;
        r.moved_passes += w[i].moved_passes;
        if (ws->mode == MODE_L2_NEON || ws->mode == MODE_L2_SME)
            for (int c = 0; c < NCLUSTER; c++) {
                r.pass_n[i][c] = w[i].nrate[c];
                r.pass_rate_med[i][c] = w[i].nrate[c] ? quantile(w[i].rate[c], w[i].nrate[c], 0.5) : 0;
                free(w[i].rate[c]);
            }
    }
    free(w);
    return r;
}

static void print_hist(const char *label, const uint64_t *h, uint64_t migrations) {
    uint64_t total = h[P0] + h[P1] + h[SUPER];
    if (!total) { printf("%s placement: no samples\n", label); return; }
    printf("%s placement (samples %llu): S %.1f%%, P0 %.1f%%, P1 %.1f%%, cluster changes %llu\n", label,
           (unsigned long long)total, 100.0 * h[SUPER] / total, 100.0 * h[P0] / total, 100.0 * h[P1] / total,
           (unsigned long long)migrations);
}

// ---------------------------------------------------------------- tests

static int passes_for(int wi) { return wi == 0 ? 50 : 35; }   // about 0.75 s and 0.8 s

static void warm_gpu(int wi) { for (int i = 0; i < 3; i++) gpu_run(wi, passes_for(wi)); }

// 10 A/A pairs of the GPU stream alone: the noise of the instrument.
static void aa_noise(int wi, double *alone, size_t *nalone) {
    double d[10];
    printf("\n### A/A noise, width %d, GPU alone, 10 pairs\n\n| pair | first GB/s | second GB/s | diff %% |\n| ---: | ---: | ---: | ---: |\n",
           WIDTH[wi]);
    WorkSpec none = {0};
    for (int i = 0; i < 10; i++) {
        Trial a = trial(&none, wi, passes_for(wi), 0), b = trial(&none, wi, passes_for(wi), 0);
        d[i] = (b.gpu_gbs - a.gpu_gbs) / a.gpu_gbs * 100;
        alone[(*nalone)++] = a.gpu_gbs;
        alone[(*nalone)++] = b.gpu_gbs;
        printf("| %d | %.2f | %.2f | %+.3f |\n", i + 1, a.gpu_gbs, b.gpu_gbs, d[i]);
    }
    double ad[10];
    for (int i = 0; i < 10; i++) ad[i] = d[i] < 0 ? -d[i] : d[i];
    printf("\nA/A: median |diff| %.3f %%, max |diff| %.3f %%, GPU alone median %.2f GB/s (min %.2f, max %.2f)\n",
           median(ad, 10), maximum(ad, 10), median(alone, *nalone), minimum(alone, *nalone),
           maximum(alone, *nalone));
}

static void test_a1(int wi, int mode) {
    const int levels[] = {1, 2, 5, 10, 15};
    if (mode == MODE_ALU)
        printf("\n## Control: CPU threads doing register-only NEON arithmetic (no memory) beside the width-%d GPU stream\n", WIDTH[wi]);
    else
        printf("\n## %s: CPU streaming readers beside the width-%d GPU stream\n", wi ? "A1b" : "A1", WIDTH[wi]);
    printf("GPU: lwie_spec_down width %d, %d passes over %.3f GB per command buffer.\n", WIDTH[wi], passes_for(wi),
           g_gpu.bytes_per_pass * 1e-9);
    printf("CPU: lwie_read_neon over a 2 GiB buffer split into disjoint slices, one per thread (2 GiB / threads, at least 136 MiB), 4 MiB chunks, QoS user-interactive.\n");
    warm_gpu(wi);
    double alone_all[400];
    size_t nall = 0;
    aa_noise(wi, alone_all, &nall);
    printf("\n| CPU threads | CPU alone GB/s | GPU alone GB/s | GPU with CPU GB/s | GPU diff %% median (min, max) | CPU beside GPU GB/s | sum GB/s | GPU loss per CPU GB/s |\n");
    printf("| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |\n");
    printf("| 0 | - | %.2f | - | - | - | %.2f | - |\n", median(alone_all, nall), median(alone_all, nall));
    char placement[5][2][200];
    for (int li = 0; li < 5; li++) {
        int L = levels[li];
        WorkSpec ws = {.n = L, .mode = mode};
        double cpu_alone[3];
        Trial ca = {0};
        uint64_t hist_alone[NCLUSTER] = {0}, mig_alone = 0;
        for (int k = 0; k < 3; k++) {
            ca = trial(&ws, wi, 0, 0.75);
            cpu_alone[k] = ca.cpu_gbs;
            for (int c = 0; c < NCLUSTER; c++) hist_alone[c] += ca.hist[c];
            mig_alone += ca.migrations;
        }
        double ga[7], gw[7], diff[7], cw[7], sum[7], loss[7];
        uint64_t hist[NCLUSTER] = {0}, mig = 0;
        WorkSpec none = {0};
        for (int p = 0; p < 7; p++) {
            Trial a, b;
            if (p % 2 == 0) { a = trial(&none, wi, passes_for(wi), 0); b = trial(&ws, wi, passes_for(wi), 0); }
            else { b = trial(&ws, wi, passes_for(wi), 0); a = trial(&none, wi, passes_for(wi), 0); }
            ga[p] = a.gpu_gbs; gw[p] = b.gpu_gbs; cw[p] = b.cpu_gbs;
            diff[p] = (b.gpu_gbs - a.gpu_gbs) / a.gpu_gbs * 100;
            sum[p] = b.gpu_gbs + b.cpu_gbs;
            loss[p] = (a.gpu_gbs - b.gpu_gbs) / b.cpu_gbs;
            for (int c = 0; c < NCLUSTER; c++) hist[c] += b.hist[c];
            mig += b.migrations;
            fprintf(stderr, "  level %d pair %d: alone %.2f with %.2f cpu %.2f\n", L, p, a.gpu_gbs, b.gpu_gbs, b.cpu_gbs);
        }
        printf("| %d | %.1f | %.2f | %.2f | %+.2f (%+.2f, %+.2f) | %.1f | %.1f | %.2f |\n", L, median(cpu_alone, 3),
               median(ga, 7), median(gw, 7), median(diff, 7), minimum(diff, 7), maximum(diff, 7), median(cw, 7),
               median(sum, 7), median(loss, 7));
        fflush(stdout);
        uint64_t t = hist_alone[0] + hist_alone[1] + hist_alone[2], u = hist[0] + hist[1] + hist[2];
        snprintf(placement[li][0], 200, "CPU alone: S %.0f%%, P0 %.0f%%, P1 %.0f%%, changes %llu", 100.0 * hist_alone[SUPER] / t,
                 100.0 * hist_alone[P0] / t, 100.0 * hist_alone[P1] / t, (unsigned long long)mig_alone);
        snprintf(placement[li][1], 200, "beside GPU: S %.0f%%, P0 %.0f%%, P1 %.0f%%, changes %llu", 100.0 * hist[SUPER] / u,
                 100.0 * hist[P0] / u, 100.0 * hist[P1] / u, (unsigned long long)mig);
    }
    printf("\nPlacement (share of 4 MiB chunks read on each cluster; changes = chunk-to-chunk cluster changes summed over threads):\n\n");
    printf("| CPU threads | CPU alone (3 windows) | beside GPU (7 trials) |\n| ---: | --- | --- |\n");
    for (int li = 0; li < 5; li++) printf("| %d | %s | %s |\n", levels[li], placement[li][0], placement[li][1]);
}

static void test_a2_mode(int mode, int n, const size_t *mib) {
    const char *name = mode == MODE_L2_SME ? "SME (LD1B four-vector, streaming mode)" : "NEON (LDP Q)";
    WorkSpec ws = {.n = n, .mode = mode};
    printf("\n### A2, %s: %d thread%s, working set%s", name, n, n > 1 ? "s" : "", n > 1 ? "s" : "");
    for (int i = 0; i < n; i++) { ws.sizes[i] = mib[i] << 20; printf("%s %zu", i ? "," : "", mib[i]); }
    printf(" MiB\n");
    WorkSpec none = {0};
    const int wi = 0;
    // CPU alone.
    Trial idle[3];
    for (int k = 0; k < 3; k++) idle[k] = trial(&ws, wi, 0, 0.75);
    // Pairs against the GPU alone.
    double ga[7], gw[7], diff[7];
    Trial busy[7];
    for (int p = 0; p < 7; p++) {
        Trial a;
        if (p % 2 == 0) { a = trial(&none, wi, passes_for(wi), 0); busy[p] = trial(&ws, wi, passes_for(wi), 0); }
        else { busy[p] = trial(&ws, wi, passes_for(wi), 0); a = trial(&none, wi, passes_for(wi), 0); }
        ga[p] = a.gpu_gbs; gw[p] = busy[p].gpu_gbs;
        diff[p] = (gw[p] - ga[p]) / ga[p] * 100;
    }
    printf("\nGPU (width 1): alone median %.2f GB/s, beside the L2 threads %.2f GB/s; paired diff median %+.3f %% (min %+.3f, max %+.3f), 7 pairs\n",
           median(ga, 7), median(gw, 7), median(diff, 7), minimum(diff, 7), maximum(diff, 7));
    // CPU rates: whole-window throughput per thread, and median per-pass rate by cluster.
    printf("\n| thread (working set) | GB/s GPU idle (median of 3 windows) | GB/s GPU streaming (median of 7) | change %% |\n| --- | ---: | ---: | ---: |\n");
    for (int i = 0; i < n; i++) {
        double a[3], b[7];
        for (int k = 0; k < 3; k++) a[k] = idle[k].thread_gbs[i];
        for (int k = 0; k < 7; k++) b[k] = busy[k].thread_gbs[i];
        printf("| %d (%zu MiB) | %.1f | %.1f | %+.1f |\n", i, ws.sizes[i] >> 20, median(a, 3), median(b, 7),
               (median(b, 7) - median(a, 3)) / median(a, 3) * 100);
    }
    printf("\nMedian per-pass rate (GB/s) by the cluster the pass ran on, passes that did not change cluster; n = passes:\n\n");
    printf("| thread (working set) | cluster | GPU idle | n | GPU streaming | n |\n| --- | --- | ---: | ---: | ---: | ---: |\n");
    for (int i = 0; i < n; i++)
        for (int c = 0; c < NCLUSTER; c++) {
            double a[3], b[7];
            size_t na = 0, nb = 0, sa = 0, sb = 0;
            for (int k = 0; k < 3; k++) if (idle[k].pass_n[i][c]) { a[na++] = idle[k].pass_rate_med[i][c]; sa += idle[k].pass_n[i][c]; }
            for (int k = 0; k < 7; k++) if (busy[k].pass_n[i][c]) { b[nb++] = busy[k].pass_rate_med[i][c]; sb += busy[k].pass_n[i][c]; }
            if (!sa && !sb) continue;
            printf("| %d (%zu MiB) | %s | %s | %zu | %s | %zu |\n", i, ws.sizes[i] >> 20, CLUSTER_NAME[c],
                   na ? [NSString stringWithFormat:@"%.1f", median(a, na)].UTF8String : "-", sa,
                   nb ? [NSString stringWithFormat:@"%.1f", median(b, nb)].UTF8String : "-", sb);
        }
    uint64_t hi[NCLUSTER] = {0}, hb[NCLUSTER] = {0}, mi = 0, mb = 0, movi = 0, movb = 0;
    for (int k = 0; k < 3; k++) { for (int c = 0; c < NCLUSTER; c++) hi[c] += idle[k].hist[c]; mi += idle[k].migrations; movi += idle[k].moved_passes; }
    for (int k = 0; k < 7; k++) { for (int c = 0; c < NCLUSTER; c++) hb[c] += busy[k].hist[c]; mb += busy[k].migrations; movb += busy[k].moved_passes; }
    printf("\n");
    print_hist("GPU idle", hi, mi);
    print_hist("GPU streaming", hb, mb);
    printf("Passes that changed cluster mid-pass: %llu idle, %llu streaming\n", (unsigned long long)movi,
           (unsigned long long)movb);
    // Which clusters held each thread: per trial, the cluster with most passes.
    printf("Per-trial cluster of each thread (most passes), GPU streaming trials:");
    for (int k = 0; k < 7; k++) {
        printf(" [");
        for (int i = 0; i < n; i++) {
            int best = 0;
            for (int c = 1; c < NCLUSTER; c++) if (busy[k].pass_n[i][c] > busy[k].pass_n[i][best]) best = c;
            printf("%s%s", i ? " " : "", CLUSTER_NAME[best]);
        }
        printf("]");
    }
    printf("\n");
    fflush(stdout);
}

static void test_a2(void) {
    printf("\n## A2: L2-resident CPU working sets beside the width-1 GPU stream\n");
    warm_gpu(0);
    double alone[40];
    size_t n = 0;
    aa_noise(0, alone, &n);
    uint64_t svl = lwie_svl_bytes();
    // Working sets: one thread alone (it stays on the Super cluster, A1), one
    // thread that fits a Performance L2 too, three small ones that fit even if
    // packed into one Performance cluster, and the inventory's 12 + 6 + 6.
    const size_t one6[] = {6}, one12[] = {12}, three2[] = {2, 2, 2}, spec[] = {12, 6, 6};
    const struct { int n; const size_t *mib; } cfg[] = {{1, one6}, {1, one12}, {3, three2}, {3, spec}};
    for (size_t k = 0; k < sizeof cfg / sizeof *cfg; k++) {
        test_a2_mode(MODE_L2_NEON, cfg[k].n, cfg[k].mib);
        if (svl == 64) test_a2_mode(MODE_L2_SME, cfg[k].n, cfg[k].mib);
        else printf("\nSME variant skipped: SVL is %llu bytes, the loop is written for 64\n", (unsigned long long)svl);
    }
}

// ---------------------------------------------------------------- E: wake latency

enum { MECH_WFE, MECH_POLL, MECH_OSSYNC, MECH_COND, MECH_SEM, NMECH };
static const char *MECH_NAME[NMECH] = {"spin LDAXR+WFE", "spin LDAR poll", "os_sync_wait_on_address",
                                        "pthread_cond", "dispatch_semaphore"};

typedef struct {
    _Alignas(128) _Atomic uint64_t seq;
    _Alignas(128) _Atomic uint64_t ack;
    _Alignas(128) uint64_t wake_t;
    int wake_cluster;
    int mech, rt_policy;
    kern_return_t policy_kr;
    pthread_mutex_t m;
    pthread_cond_t c;
    dispatch_semaphore_t sem;
} Ping;

static const uint64_t PING_EXIT = UINT64_MAX;

static void *helper_main(void *arg) {
    Ping *p = arg;
    if (p->rt_policy) {
        // Real-time band: period 5 ms, computation 100 us, constraint 1 ms (in mach ticks).
        double per_us = 1e3 * g_tb.denom / g_tb.numer;
        thread_time_constraint_policy_data_t pol = {
            .period = (uint32_t)(5000 * per_us), .computation = (uint32_t)(100 * per_us),
            .constraint = (uint32_t)(1000 * per_us), .preemptible = 1};
        p->policy_kr = thread_policy_set(mach_thread_self(), THREAD_TIME_CONSTRAINT_POLICY, (thread_policy_t)&pol,
                                         THREAD_TIME_CONSTRAINT_POLICY_COUNT);
    }
    for (uint64_t expect = 1;; expect++) {
        uint64_t v = 0;
        switch (p->mech) {
        case MECH_WFE: v = lwie_wait_wfe((const uint64_t *)&p->seq, expect); break;
        case MECH_POLL: v = lwie_wait_poll((const uint64_t *)&p->seq, expect); break;
        case MECH_OSSYNC:
            while ((v = atomic_load_explicit(&p->seq, memory_order_acquire)) < expect)
                os_sync_wait_on_address((void *)&p->seq, v, 8, OS_SYNC_WAIT_ON_ADDRESS_NONE);
            break;
        case MECH_COND:
            pthread_mutex_lock(&p->m);
            while ((v = atomic_load_explicit(&p->seq, memory_order_acquire)) < expect) pthread_cond_wait(&p->c, &p->m);
            pthread_mutex_unlock(&p->m);
            break;
        case MECH_SEM:
            dispatch_semaphore_wait(p->sem, DISPATCH_TIME_FOREVER);
            v = atomic_load_explicit(&p->seq, memory_order_acquire);
            break;
        }
        uint64_t t = mach_absolute_time();
        if (v == PING_EXIT) break;
        p->wake_t = t;
        p->wake_cluster = current_cluster();
        atomic_store_explicit(&p->ack, expect, memory_order_release);
    }
    return NULL;
}

static void ping_send(Ping *p, uint64_t v) {
    switch (p->mech) {
    case MECH_WFE: case MECH_POLL: atomic_store_explicit(&p->seq, v, memory_order_release); break;
    case MECH_OSSYNC:
        atomic_store_explicit(&p->seq, v, memory_order_release);
        os_sync_wake_by_address_any((void *)&p->seq, 8, OS_SYNC_WAKE_BY_ADDRESS_NONE);
        break;
    case MECH_COND:
        pthread_mutex_lock(&p->m);
        atomic_store_explicit(&p->seq, v, memory_order_release);
        pthread_cond_signal(&p->c);
        pthread_mutex_unlock(&p->m);
        break;
    case MECH_SEM:
        atomic_store_explicit(&p->seq, v, memory_order_release);
        dispatch_semaphore_signal(p->sem);
        break;
    }
}

static _Atomic int g_gpu_bg_stop;
static double g_gpu_bg_gbs;
static void *gpu_bg_main(void *arg) {
    (void)arg;
    double bytes = 0, secs = 0;
    while (!atomic_load(&g_gpu_bg_stop)) { secs += gpu_run(0, 10); bytes += 10 * g_gpu.bytes_per_pass; }
    g_gpu_bg_gbs = bytes / secs * 1e-9;
    return NULL;
}

static void spin_until(uint64_t deadline) { while (mach_absolute_time() < deadline) {} }

// One configuration: n hand-offs separated by gaps drawn in [gap_lo, gap_hi] us.
static void ping_run(int mech, int rt, int n, double gap_lo, double gap_hi, const char *gpu_state) {
    Ping *p = NULL;
    posix_memalign((void **)&p, 128, sizeof *p);
    memset((void *)p, 0, sizeof *p);
    p->mech = mech;
    p->rt_policy = rt;
    pthread_mutex_init(&p->m, NULL);
    pthread_cond_init(&p->c, NULL);
    p->sem = dispatch_semaphore_create(0);
    pthread_t h = spawn(helper_main, p);
    usleep(20000);
    double *one = malloc(n * sizeof(double)), *rt_us = malloc(n * sizeof(double));
    double same[n], cross[n];
    size_t ns = 0, nc = 0;
    uint64_t hc[NCLUSTER] = {0}, mc[NCLUSTER] = {0};
    double per_us = 1e3 * g_tb.denom / g_tb.numer;
    uint64_t x = 88172645463325252ull;
    for (int i = 1; i <= n; i++) {
        x ^= x << 13; x ^= x >> 7; x ^= x << 17;
        double gap = gap_lo + (gap_hi - gap_lo) * (double)(x % 1000000) / 1e6;
        spin_until(mach_absolute_time() + (uint64_t)(gap * per_us));
        int main_cluster = current_cluster();
        uint64_t t0 = mach_absolute_time();
        ping_send(p, (uint64_t)i);
        lwie_wait_poll((const uint64_t *)&p->ack, (uint64_t)i);
        uint64_t t2 = mach_absolute_time();
        one[i - 1] = ticks_ns(p->wake_t - t0) * 1e-3;
        rt_us[i - 1] = ticks_ns(t2 - t0) * 1e-3;
        hc[p->wake_cluster]++;
        mc[main_cluster]++;
        if (p->wake_cluster == main_cluster) same[ns++] = one[i - 1]; else cross[nc++] = one[i - 1];
    }
    ping_send(p, PING_EXIT);
    pthread_join(h, NULL);
    double o50 = quantile(one, n, 0.5), o90 = quantile(one, n, 0.9), o99 = quantile(one, n, 0.99),
           o999 = quantile(one, n, 0.999), omax = one[n - 1];
    double r50 = quantile(rt_us, n, 0.5), r99 = quantile(rt_us, n, 0.99);
    printf("| %s | %s | %s | %.0f-%.0f | %d | %.3f | %.3f | %.3f | %.2f | %.1f | %.3f | %.3f | %s / %s | S %.0f%% P %.0f%% | %s |\n",
           MECH_NAME[mech], rt ? (p->policy_kr == KERN_SUCCESS ? "time-constraint" : "time-constraint (FAILED)") : "QoS UI",
           gpu_state, gap_lo, gap_hi, n, o50, o90, o99, o999, omax, r50, r99,
           ns ? [NSString stringWithFormat:@"%.3f", quantile(same, ns, 0.5)].UTF8String : "-",
           nc ? [NSString stringWithFormat:@"%.3f", quantile(cross, nc, 0.5)].UTF8String : "-",
           100.0 * hc[SUPER] / n, 100.0 * (hc[P0] + hc[P1]) / n,
           [NSString stringWithFormat:@"%.0f%% same", 100.0 * ns / n].UTF8String);
    fflush(stdout);
    free(one); free(rt_us); free(p);
}

static void test_e(void) {
    printf("\n## E: helper wake latency\n\n");
    printf("One-way = helper's mach_absolute_time after it wakes minus the waker's just before it signals (us); round trip adds the helper's acknowledgement seen by the waker spinning. Tick 41.7 ns.\n\n");
    printf("| mechanism | helper policy | GPU | gap us | n | p50 | p90 | p99 | p99.9 | max | RT p50 | RT p99 | p50 same / cross cluster | helper woke on | waker and helper |\n");
    printf("| --- | --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | --- | --- | --- |\n");
    for (int gpu = 0; gpu < 2; gpu++) {
        pthread_t bg = 0;
        if (gpu) { atomic_store(&g_gpu_bg_stop, 0); bg = spawn(gpu_bg_main, NULL); usleep(200000); }
        const char *state = gpu ? "streaming" : "idle";
        for (int rt = 0; rt < 2; rt++)
            for (int m = 0; m < NMECH; m++) {
                ping_run(m, rt, 20000, 20, 300, state);
                ping_run(m, rt, 400, 5000, 5000, state);
            }
        if (gpu) {
            atomic_store(&g_gpu_bg_stop, 1);
            pthread_join(bg, NULL);
            printf("\nBackground GPU stream during the busy rows: %.1f GB/s (width 1).\n\n", g_gpu_bg_gbs);
        }
    }
}

// ---------------------------------------------------------------- probe and gpu

static void test_probe(void) {
    const char *keys[] = {"hw.cachelinesize", "hw.l1icachesize", "hw.l1dcachesize", "hw.l2cachesize",
                          "hw.perflevel0.l2cachesize", "hw.perflevel1.l2cachesize", "hw.pagesize"};
    for (size_t i = 0; i < sizeof keys / sizeof *keys; i++) {
        uint64_t v = 0;
        size_t len = sizeof v;
        if (sysctlbyname(keys[i], &v, &len, NULL, 0) == 0) printf("%s = %llu\n", keys[i], (unsigned long long)v);
    }
    printf("SVL = %llu bytes\n", (unsigned long long)lwie_svl_bytes());
    id<MTLDevice> d = g_gpu.dev;
    printf("Metal: %s, maxBufferLength %llu, recommendedMaxWorkingSetSize %llu, hasUnifiedMemory %d, Apple10 %d\n",
           d.name.UTF8String, (unsigned long long)d.maxBufferLength, (unsigned long long)d.recommendedMaxWorkingSetSize,
           d.hasUnifiedMemory, [d supportsFamily:MTLGPUFamilyApple10]);
    for (int i = 0; i < 2; i++)
        printf("pipeline width %d: threadExecutionWidth %lu, maxTotalThreadsPerThreadgroup %lu, threads %u, rows per group %u\n",
               WIDTH[i], (unsigned long)g_gpu.pso[i].threadExecutionWidth,
               (unsigned long)g_gpu.pso[i].maxTotalThreadsPerThreadgroup, g_gpu.threads[i], g_gpu.rows_per_group[i]);
    // Sanity of the CPU loops: checksums of the same buffer through NEON and SME agree.
    uint8_t *b = alloc_buffer(1 << 20, 7);
    printf("checksum NEON %016llx, SME %016llx\n", (unsigned long long)lwie_read_neon(b, 1 << 20, 1),
           (unsigned long long)lwie_read_sme(b, 1 << 20, 1));
    munmap(b, 1 << 20);
}

static void test_gpu(void) {
    printf("\n## The GPU stream alone\n\n");
    warm_gpu(0);
    warm_gpu(1);
    double r[2][9];
    for (int k = 0; k < 9; k++)
        for (int j = 0; j < 2; j++) {
            int wi = (k % 2) ? 1 - j : j;
            double s = gpu_run(wi, passes_for(wi));
            r[wi][k] = gpu_gbs(wi, passes_for(wi), s);
        }
    for (int wi = 0; wi < 2; wi++)
        printf("width %d: median %.2f GB/s (min %.2f, max %.2f), %.2f ms per 8.43 GB, 9 command buffers of %d passes\n",
               WIDTH[wi], median(r[wi], 9), minimum(r[wi], 9), maximum(r[wi], 9), 8.43 / median(r[wi], 9) * 1e3,
               passes_for(wi));
}

int main(int argc, char **argv) {
    setvbuf(stdout, NULL, _IOLBF, 0);
    mach_timebase_info(&g_tb);
    set_qos_self();
    if (argc < 2) { fprintf(stderr, "usage: bench probe|gpu|a1|a1b|ctl|a2|e\n"); return 2; }
    const char *t = argv[1];
    gpu_init();
    if (!strcmp(t, "a1") || !strcmp(t, "a1b")) g_stream_buf = alloc_buffer(STREAM_BYTES, 3);
    if (!strcmp(t, "probe")) test_probe();
    else if (!strcmp(t, "gpu")) test_gpu();
    else if (!strcmp(t, "a1")) test_a1(0, MODE_STREAM);
    else if (!strcmp(t, "a1b")) test_a1(1, MODE_STREAM);
    else if (!strcmp(t, "ctl")) { test_a1(1, MODE_ALU); test_a1(0, MODE_ALU); }
    else if (!strcmp(t, "a2")) test_a2();
    else if (!strcmp(t, "e")) test_e();
    else { fprintf(stderr, "unknown test %s\n", t); return 2; }
    return 0;
}

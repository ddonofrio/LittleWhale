// Probe of the GPU's matrix operations (Metal 4 TensorOps, imm.metal) at the
// shapes of a generation step, next to the engine's exact float kernel
// lwie_spec_down (inference/src/spec_q8.metal, path in LWIE_SPEC_METAL).
//
//   imm types           which operand types compile in matmul2d (one library each)
//   imm check           exactness of each path against CPU references
//   imm bits            how many bits the float-output paths keep
//   imm sweep R K       tile shapes of the int8 blocked kernel on one matrix shape
//   imm time R K        the timing table for one matrix shape (rows R, columns K)
//   imm focus [R K]     the verdict's few variants on one shape (default 12288 x 4096)
//   imm hand            the hand-loaded FP32 form against lwie_spec_down (gate shape)
//   imm fp32            FP32 unit rate and the scale stage again (gate shape)
//   imm time2           the timing table for 12288 x 4096 then 4096 x 12288
//
// Timing: NMAT distinct synthetic matrices of R x K 8-bit values plus one half
// scale per 32 values (and, for the FP16 route, the same matrices expanded to
// half), one dispatch per matrix in one command buffer, so that every matrix
// comes from memory; GPU time of the command buffer (GPUEndTime - GPUStartTime)
// divided by NMAT. 2 warm-up rounds then ROUNDS timed rounds, the order of the
// variants rotated and reversed from round to round.

#import <Foundation/Foundation.h>
#import <Metal/Metal.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

enum { I8, U8, F16, F32, I32, BF16, I16 };
static const char *TYPE[] = {"int8_t", "uint8_t", "half", "float", "int32_t", "bfloat", "int16_t"};
static const char *SHORT[] = {"i8", "u8", "f16", "f32", "i32", "bf16", "i16"};

typedef struct { uint32_t rows, k, cols, pad; } ImmParams;
typedef struct { uint32_t rows, blocks, x_stride, y_stride; } SpecParams;

enum { RAW, BLK, SPEC, HAND };
typedef struct {
    int kind, tx, tw, ty, tm, tn, g, kb, colf, cols;
    int sn, sr, sh, sg, ss, reps;   // spec: template N, R, H, G, SIMD groups; dispatches per matrix
    char name[128];
    id<MTLComputePipelineState> pso;
    double t[64];
    int nt;
} Var;

static id<MTLDevice> dev;
static id<MTLCommandQueue> queue;
static const int NMAT = 8, ROUNDS = 9, MAXCOLS = 256;

static int cmpd(const void *a, const void *b) { double x = *(const double *)a, y = *(const double *)b; return x < y ? -1 : x > y; }
static double med(const double *v, int n) { double t[64]; memcpy(t, v, n * sizeof *v); qsort(t, n, sizeof *t, cmpd); return t[n / 2]; }
static double vmin(const double *v, int n) { double m = v[0]; for (int i = 1; i < n; i++) m = v[i] < m ? v[i] : m; return m; }
static double vmax(const double *v, int n) { double m = v[0]; for (int i = 1; i < n; i++) m = v[i] > m ? v[i] : m; return m; }

static uint64_t rng = 0x9E3779B97F4A7C15ull;
static uint64_t next(void) { rng ^= rng << 13; rng ^= rng >> 7; rng ^= rng << 17; return rng; }
static double unif(void) { return (double)(next() >> 11) * 0x1p-53; }
static double gauss(void) { double u = unif() + 1e-300, v = unif(); return sqrt(-2 * log(u)) * cos(2 * M_PI * v); }

static NSString *read_file(const char *path) {
    NSError *err = nil;
    NSString *s = [NSString stringWithContentsOfFile:@(path) encoding:NSUTF8StringEncoding error:&err];
    if (!s) { fprintf(stderr, "cannot read %s\n", path); exit(1); }
    return s;
}
static const char *here_metal(void) {
    const char *p = getenv("LWIE_IMM_METAL");
    if (!p) { fprintf(stderr, "set LWIE_IMM_METAL to imm.metal\n"); exit(1); }
    return p;
}

static void name_var(Var *v) {
    if (v->kind == RAW)
        snprintf(v->name, sizeof v->name, "raw_%s_%s_%s_%d_%d_%d", SHORT[v->tx], SHORT[v->tw], SHORT[v->ty], v->tm, v->tn, v->g);
    else if (v->kind == BLK)
        snprintf(v->name, sizeof v->name, "blk_%s_%s_%s_%d_%d_%d_k%d_c%d", SHORT[v->tx], SHORT[v->tw], SHORT[v->ty], v->tm, v->tn, v->g, v->kb, v->colf);
    else if (v->kind == HAND)
        snprintf(v->name, sizeof v->name, "hand_r%d_n%d_g4_a%d", v->tm, v->tn, v->kb);
    else
        snprintf(v->name, sizeof v->name, "spec_n%d_r%d_h%d_g%d", v->sn, v->sr, v->sh, v->sg);
}
static NSString *instance(const Var *v) {
    if (v->kind == RAW)
        return [NSString stringWithFormat:@"template [[host_name(\"%s\")]] kernel void imm_raw<%s, %s, %s, %d, %d, %d>(IMM_RAW_ARGS(%s, %s, %s));\n",
                v->name, TYPE[v->tx], TYPE[v->tw], TYPE[v->ty], v->tm, v->tn, v->g, TYPE[v->tx], TYPE[v->tw], TYPE[v->ty]];
    if (v->kind == BLK)
        return [NSString stringWithFormat:@"template [[host_name(\"%s\")]] kernel void imm_blocked<%s, %s, %s, %d, %d, %d, %d, %d>(IMM_BLK_ARGS(%s, %s));\n",
                v->name, TYPE[v->tx], TYPE[v->tw], TYPE[v->ty], v->tm, v->tn, v->g, v->kb, v->colf, TYPE[v->tx], TYPE[v->tw]];
    return [NSString stringWithFormat:@"template [[host_name(\"%s\")]] kernel void lwie_spec_down<%d, %d, %d, %d>(LWIE_SPEC_ONE_ARGS);\n",
            v->name, v->sn, v->sr, v->sh, v->sg];
}

// Compiles every variant of the list (imm.metal or spec_q8.metal source).
static void build(Var *vs, int n) {
    NSMutableString *imm = [read_file(here_metal()) mutableCopy], *spec = nil;
    int nimm = 0, nspec = 0;
    for (int i = 0; i < n; i++) {
        name_var(&vs[i]);
        int seen = 0;   // one instantiation per template (cols is a run-time argument)
        for (int j = 0; j < i; j++) seen |= !strcmp(vs[j].name, vs[i].name);
        if (vs[i].kind == HAND) { nimm++; continue; }   // imm_hand's instances are in imm.metal
        if (seen) continue;
        if (vs[i].kind == SPEC) {
            if (!spec) {
                const char *p = getenv("LWIE_SPEC_METAL");
                if (!p) { fprintf(stderr, "set LWIE_SPEC_METAL to inference/src/spec_q8.metal\n"); exit(1); }
                spec = [read_file(p) mutableCopy];
            }
            [spec appendString:instance(&vs[i])]; nspec++;
        } else { [imm appendString:instance(&vs[i])]; nimm++; }
    }
    NSError *err = nil;
    id<MTLLibrary> li = nil, ls = nil;
    if (nimm) { li = [dev newLibraryWithSource:imm options:nil error:&err]; if (!li) { fprintf(stderr, "imm.metal: %s\n", err.localizedDescription.UTF8String); exit(1); } }
    if (nspec) { ls = [dev newLibraryWithSource:spec options:nil error:&err]; if (!ls) { fprintf(stderr, "spec: %s\n", err.localizedDescription.UTF8String); exit(1); } }
    for (int i = 0; i < n; i++) {
        id<MTLFunction> f = [(vs[i].kind == SPEC ? ls : li) newFunctionWithName:@(vs[i].name)];
        vs[i].pso = [dev newComputePipelineStateWithFunction:f error:&err];
        if (!vs[i].pso) { fprintf(stderr, "pipeline %s: %s\n", vs[i].name, err.localizedDescription.UTF8String); exit(1); }
    }
}

// ------------------------------------------------------------------ buffers

typedef struct {
    uint32_t rows, k;
    id<MTLBuffer> wq[8], wh[8], wf[8];   // values (rows x k int8) then scales ([k/32][rows] half); FP16 and FP32 copies
    id<MTLBuffer> x8, xh, xf32, xfac, y;
} Set;

static void fill_set(Set *s, uint32_t rows, uint32_t k, int want_half) {
    s->rows = rows; s->k = k;
    const size_t values = (size_t)rows * k, scales = (size_t)rows * (k / 32);
    for (int m = 0; m < NMAT; m++) {
        s->wq[m] = [dev newBufferWithLength:values + scales * 2 options:MTLResourceStorageModeShared];
        uint64_t *v = s->wq[m].contents;
        for (size_t i = 0; i < values / 8; i++) v[i] = next();
        uint16_t *sc = (uint16_t *)((uint8_t *)s->wq[m].contents + values);
        for (size_t i = 0; i < scales; i++) sc[i] = 0x1400 + (uint16_t)(next() & 0x3FF);   // about 1e-3
        if (want_half) {
            s->wh[m] = [dev newBufferWithLength:values * 2 options:MTLResourceStorageModeShared];
            __fp16 *h = s->wh[m].contents;
            const int8_t *q = s->wq[m].contents;
            for (size_t i = 0; i < values; i++) h[i] = (__fp16)(q[i] * 0.001f);
        }
        if (want_half == 2) {   // FP32 weights too (four bytes per weight), for the FP32 unit's rate
            s->wf[m] = [dev newBufferWithLength:values * 4 options:MTLResourceStorageModeShared];
            float *f = s->wf[m].contents;
            const int8_t *q = s->wq[m].contents;
            for (size_t i = 0; i < values; i++) f[i] = q[i] * 0.001f;
        }
    }
    s->x8 = [dev newBufferWithLength:(size_t)MAXCOLS * k options:MTLResourceStorageModeShared];
    s->xh = [dev newBufferWithLength:(size_t)MAXCOLS * k * 2 options:MTLResourceStorageModeShared];
    s->xf32 = [dev newBufferWithLength:(size_t)MAXCOLS * k * 4 options:MTLResourceStorageModeShared];
    s->xfac = [dev newBufferWithLength:(size_t)MAXCOLS * (k / 32) * 4 options:MTLResourceStorageModeShared];
    s->y = [dev newBufferWithLength:(size_t)MAXCOLS * rows * 4 options:MTLResourceStorageModeShared];
    int8_t *x8 = s->x8.contents; __fp16 *xh = s->xh.contents; float *xf = s->xf32.contents, *fa = s->xfac.contents;
    for (size_t i = 0; i < (size_t)MAXCOLS * k; i++) { float g = (float)gauss(); x8[i] = (int8_t)(next() & 0xFF); xh[i] = (__fp16)g; xf[i] = g; }
    for (size_t i = 0; i < (size_t)MAXCOLS * (k / 32); i++) fa[i] = 0x1p-20f;
}

static double bytes_per_weight(const Var *v) {
    if (v->kind == RAW && v->tw == F16) return 2.0;
    if (v->kind == RAW && v->tw == F32) return 4.0;
    return 34.0 / 32.0;   // values and Q8_0 scales, as the engine reads them
}

static void encode(id<MTLComputeCommandEncoder> enc, const Var *v, Set *s, int m) {
    [enc setComputePipelineState:v->pso];
    if (v->kind == SPEC) {
        SpecParams p = {s->rows, s->k / 32, s->k, s->rows};
        const uint32_t rows_per_group = v->ss / v->sg * v->sr;
        const int per = v->sn * v->sg;   // positions of one dispatch
        [enc setBuffer:s->wq[m] offset:0 atIndex:0];
        [enc setBytes:&p length:sizeof p atIndex:3];
        for (int r = 0; r < v->reps; r++) {
            [enc setBuffer:s->xf32 offset:(size_t)r * per * s->k * 4 atIndex:1];
            [enc setBuffer:s->y offset:(size_t)r * per * s->rows * 4 atIndex:2];
            [enc dispatchThreadgroups:MTLSizeMake(s->rows / rows_per_group, 1, 1) threadsPerThreadgroup:MTLSizeMake(v->ss * 32, 1, 1)];
        }
        return;
    }
    if (v->kind == HAND) {   // tm = row tiles of 8 per SIMD group, 4 SIMD groups
        ImmParams p = {s->rows, s->k, (uint32_t)v->cols, 0};
        [enc setBuffer:s->wq[m] offset:0 atIndex:0];
        [enc setBuffer:s->xf32 offset:0 atIndex:1];
        [enc setBuffer:s->y offset:0 atIndex:2];
        [enc setBytes:&p length:sizeof p atIndex:3];
        [enc dispatchThreadgroups:MTLSizeMake(s->rows / (4 * 8 * v->tm), 1, 1) threadsPerThreadgroup:MTLSizeMake(128, 1, 1)];
        return;
    }
    ImmParams p = {s->rows, s->k, (uint32_t)v->cols, 0};
    [enc setBuffer:(v->tw == F16 ? s->wh[m] : v->tw == F32 ? s->wf[m] : s->wq[m]) offset:0 atIndex:0];
    [enc setBuffer:(v->tx == F16 ? s->xh : v->tx == F32 ? s->xf32 : s->x8) offset:0 atIndex:1];
    [enc setBuffer:s->y offset:0 atIndex:2];
    [enc setBytes:&p length:sizeof p atIndex:3];
    if (v->kind == BLK) {
        [enc setBuffer:s->wq[m] offset:(size_t)s->rows * s->k atIndex:4];
        [enc setBuffer:s->xfac offset:0 atIndex:5];
    }
    const NSUInteger groups = (s->rows / v->tm) * (v->cols / v->tn);
    [enc dispatchThreadgroups:MTLSizeMake(groups, 1, 1) threadsPerThreadgroup:MTLSizeMake(v->g * 32, 1, 1)];
}

static double run_once(const Var *v, Set *s) {
    @autoreleasepool {
        id<MTLCommandBuffer> cb = [queue commandBuffer];
        id<MTLComputeCommandEncoder> enc = [cb computeCommandEncoder];
        for (int m = 0; m < NMAT; m++) encode(enc, v, s, m);
        [enc endEncoding];
        [cb commit];
        [cb waitUntilCompleted];
        if (cb.error) { fprintf(stderr, "GPU error in %s: %s\n", v->name, cb.error.localizedDescription.UTF8String); exit(1); }
        return (cb.GPUEndTime - cb.GPUStartTime) / NMAT;
    }
}

static void measure(Var *vs, int n, Set *s) {
    for (int r = -2; r < ROUNDS; r++) {
        for (int j = 0; j < n; j++) {
            const int rr = r < 0 ? 0 : r;
            int i = (j + rr * 3) % n;
            if (rr & 1) i = n - 1 - i;
            const double t = run_once(&vs[i], s);
            if (r >= 0) vs[i].t[vs[i].nt++] = t;
        }
    }
}

static void report(Var *vs, int n, Set *s) {
    printf("%-34s %5s %9s %9s %9s %8s %8s\n", "variant", "cols", "med_ms", "min_ms", "max_ms", "TMAC/s", "GB/s");
    for (int i = 0; i < n; i++) {
        const Var *v = &vs[i];
        const double md = med(v->t, v->nt), w = (double)s->rows * s->k;
        printf("%-34s %5d %9.4f %9.4f %9.4f %8.2f %8.1f\n", v->name, v->cols, md * 1e3, vmin(v->t, v->nt) * 1e3,
               vmax(v->t, v->nt) * 1e3, w * v->cols / md * 1e-12, w * bytes_per_weight(v) / md * 1e-9);
    }
    fflush(stdout);
}

static Var raw(int tx, int tw, int ty, int tm, int tn, int g, int cols) {
    return (Var){.kind = RAW, .tx = tx, .tw = tw, .ty = ty, .tm = tm, .tn = tn, .g = g, .cols = cols};
}
static Var blk(int tx, int tw, int ty, int tm, int tn, int g, int kb, int colf, int cols) {
    return (Var){.kind = BLK, .tx = tx, .tw = tw, .ty = ty, .tm = tm, .tn = tn, .g = g, .kb = kb, .colf = colf, .cols = cols};
}
// The engine's lwie_spec_down instances (inference/src/spec_q8.rs, SHAPES, DownTile
// row; width 1 is the single-position shape of bench.m); 32 and 64 positions
// repeat the 16-position instance over successive position groups.
static Var spec(int width) {
    Var v = {.kind = SPEC, .cols = width, .reps = 1};
    switch (width) {
    case 1: v.sn = 1; v.sr = 2; v.sh = 0; v.sg = 1; v.ss = 4; break;
    case 2: v.sn = 2; v.sr = 2; v.sh = 0; v.sg = 1; v.ss = 4; break;
    case 4: v.sn = 4; v.sr = 2; v.sh = 0; v.sg = 1; v.ss = 4; break;
    case 8: v.sn = 4; v.sr = 4; v.sh = 1; v.sg = 2; v.ss = 8; break;
    default: v.sn = 4; v.sr = 4; v.sh = 1; v.sg = 4; v.ss = 16; v.reps = width / 16; break;
    }
    return v;
}

// Smallest tile width for `cols` columns: at most 64, a multiple of 8 that divides cols.
static int tile_n(int cols) { return cols <= 64 ? cols : (cols % 64 == 0 ? 64 : 32); }

// ------------------------------------------------------------------ modes

static void mode_types(void) {
    const int combos[][3] = {
        {I8, I8, I32}, {U8, U8, I32}, {I8, U8, I32}, {U8, I8, I32}, {I8, I8, F32}, {I16, I16, I32}, {I16, I8, I32},
        {F16, I8, F32}, {I8, F16, F32}, {F16, U8, F32}, {F16, F16, F32}, {F32, I8, F32}, {F32, F32, F32},
        {BF16, I8, F32}, {F16, I8, F16}, {I8, I8, F16},
    };
    NSString *base = read_file(here_metal());
    for (size_t c = 0; c < sizeof combos / sizeof combos[0]; c++) {
        Var v = raw(combos[c][0], combos[c][1], combos[c][2], 64, 32, 4, 32);
        name_var(&v);
        NSString *src = [base stringByAppendingString:instance(&v)];
        NSError *err = nil;
        id<MTLLibrary> lib = [dev newLibraryWithSource:src options:nil error:&err];
        id<MTLComputePipelineState> pso = nil;
        if (lib) pso = [dev newComputePipelineStateWithFunction:[lib newFunctionWithName:@(v.name)] error:&err];
        const char *msg = err ? err.localizedDescription.UTF8String : "";
        const char *first = strstr(msg, "error:");
        printf("%-7s x %-7s -> %-7s : %s", TYPE[combos[c][0]], TYPE[combos[c][1]], TYPE[combos[c][2]], pso ? "compiles\n" : "refused: ");
        if (!pso) { char line[200] = {0}; strncpy(line, first ? first : msg, 199); char *nl = strchr(line, '\n'); if (nl) *nl = 0; printf("%s\n", line); }
    }
}

// Exactness checks against CPU references on one small matrix.
static void mode_check(void) {
    const uint32_t rows = 128, k = 4096, cols = 32, blocks = k / 32;
    Set s; memset((void *)&s, 0, sizeof s);
    s.rows = rows; s.k = k;
    const size_t values = (size_t)rows * k;
    s.wq[0] = [dev newBufferWithLength:values + rows * blocks * 2 options:MTLResourceStorageModeShared];
    s.wh[0] = [dev newBufferWithLength:values * 2 options:MTLResourceStorageModeShared];
    s.x8 = [dev newBufferWithLength:(size_t)cols * k options:MTLResourceStorageModeShared];
    s.xh = [dev newBufferWithLength:(size_t)cols * k * 2 options:MTLResourceStorageModeShared];
    s.xf32 = [dev newBufferWithLength:(size_t)cols * k * 4 options:MTLResourceStorageModeShared];
    s.xfac = [dev newBufferWithLength:(size_t)cols * blocks * 4 options:MTLResourceStorageModeShared];
    s.y = [dev newBufferWithLength:(size_t)cols * rows * 4 options:MTLResourceStorageModeShared];
    int8_t *w = s.wq[0].contents, *x8 = s.x8.contents;
    __fp16 *ws = (__fp16 *)(w + values), *wh = s.wh[0].contents, *xh = s.xh.contents;
    float *xf = s.xfac.contents, *x32 = s.xf32.contents;
    for (size_t i = 0; i < values; i++) { w[i] = (int8_t)(next() & 0xFF); wh[i] = (__fp16)(w[i] / 128.0f); }
    for (size_t i = 0; i < (size_t)rows * blocks; i++) ws[i] = (__fp16)(0.0005 + 0.002 * unif());
    for (size_t i = 0; i < (size_t)cols * k; i++) { x8[i] = (int8_t)(next() & 0xFF); xh[i] = (__fp16)(gauss() * exp2(-8 * unif())); x32[i] = (float)(gauss() * exp2(-8 * unif())); }
    for (size_t i = 0; i < (size_t)cols * blocks; i++) xf[i] = ldexpf(1.0f, -(int)(next() % 20));

    Var vs[] = {raw(I8, I8, I32, 64, 32, 4, cols), raw(F16, I8, F32, 64, 32, 4, cols), raw(F16, F16, F32, 64, 32, 4, cols),
                raw(F32, I8, F32, 64, 32, 4, cols),
                blk(I8, I8, I32, 64, 32, 4, 32, 1, cols), blk(F16, I8, F32, 64, 32, 4, 32, 1, cols),
                blk(F32, I8, F32, 64, 32, 4, 32, 1, cols)};
    const int n = sizeof vs / sizeof vs[0];
    build(vs, n);
    for (int i = 0; i < n; i++) {
        @autoreleasepool {
            id<MTLCommandBuffer> cb = [queue commandBuffer];
            id<MTLComputeCommandEncoder> enc = [cb computeCommandEncoder];
            memset(s.y.contents, 0x7F, (size_t)cols * rows * 4);
            encode(enc, &vs[i], &s, 0);
            [enc endEncoding]; [cb commit]; [cb waitUntilCompleted];
        }
        const int32_t *yi = s.y.contents; const float *yf = s.y.contents;
        long mism = 0; double worst = 0, worst32 = 0, rms = 0;
        for (uint32_t c = 0; c < cols; c++)
            for (uint32_t r = 0; r < rows; r++) {
                double ref = 0, mag = 0; float f32 = 0; long long iref = 0;
                for (uint32_t b = 0; b < blocks; b++) {
                    long long ib = 0; double db = 0, dm = 0; float fb = 0;
                    for (uint32_t j = b * 32; j < b * 32 + 32; j++) {
                        const size_t wi = (size_t)r * k + j, xi = (size_t)c * k + j;
                        if (vs[i].tx == I8) { ib += (long long)w[wi] * x8[xi]; }
                        else {
                            const double a = vs[i].tx == F32 ? (double)x32[xi] : (double)xh[xi];
                            const double bb = vs[i].tw == F16 ? (double)wh[wi] : (double)w[wi];
                            db += a * bb; dm += fabs(a * bb); fb = fmaf((float)a, (float)bb, fb);
                        }
                    }
                    if (vs[i].kind == BLK) {
                        const double f = (double)(float)ws[(size_t)b * rows + r] * xf[(size_t)b * cols + c];
                        const double p = vs[i].tx == I8 ? (double)ib : (double)(float)db;
                        ref += p * f; mag += fabs(vs[i].tx == I8 ? (double)ib : dm) * f;
                        f32 = fmaf(vs[i].tx == I8 ? (float)ib : fb, (float)f, f32);
                    } else { iref += ib; ref += vs[i].tx == I8 ? (double)ib : db; mag += vs[i].tx == I8 ? fabs((double)ib) : dm; f32 += fb; }
                }
                const size_t o = (size_t)c * rows + r;
                if (vs[i].kind == RAW && vs[i].ty == I32) { if (yi[o] != iref) mism++; continue; }
                const double e = fabs(yf[o] - ref) / (mag > 0 ? mag : 1), e32 = fabs(f32 - ref) / (mag > 0 ? mag : 1);
                if (e > worst) worst = e;
                if (e32 > worst32) worst32 = e32;
                rms += e * e;
                if (!(e < 1e-3)) mism++;
            }
        if (vs[i].kind == RAW && vs[i].ty == I32)
            printf("%-34s int32 results differing from exact: %ld of %u\n", vs[i].name, mism, rows * cols);
        else
            printf("%-34s |GPU-exact|/sum|terms|: max %.3g rms %.3g (CPU fp32 sequential: max %.3g); over 1e-3: %ld\n",
                   vs[i].name, worst, sqrt(rms / (rows * cols)), worst32, mism);
    }
}

// How many bits the float-output paths keep: column c computes
// 1 * 1 + 2^-e(c) * 1 (accumulation), and x(c) * 1 with x(c) = 1 + 2^-e(c)
// (operand rounding, float activations only), over the whole K (raw) and in
// K slices of 32 (blocked, scale 1).
static void mode_bits(void) {
    const uint32_t rows = 64, k = 4096, cols = 32, blocks = k / 32;
    Set s; memset((void *)&s, 0, sizeof s);
    s.rows = rows; s.k = k;
    s.wq[0] = [dev newBufferWithLength:(size_t)rows * k + rows * blocks * 2 options:MTLResourceStorageModeShared];
    s.xh = [dev newBufferWithLength:(size_t)cols * k * 2 options:MTLResourceStorageModeShared];
    s.xf32 = [dev newBufferWithLength:(size_t)cols * k * 4 options:MTLResourceStorageModeShared];
    s.xfac = [dev newBufferWithLength:(size_t)cols * blocks * 4 options:MTLResourceStorageModeShared];
    s.y = [dev newBufferWithLength:(size_t)cols * rows * 4 options:MTLResourceStorageModeShared];
    int8_t *w = s.wq[0].contents;
    __fp16 *ws = (__fp16 *)(w + (size_t)rows * k);
    memset(w, 0, (size_t)rows * k);
    for (uint32_t r = 0; r < rows; r++) { w[(size_t)r * k] = 1; w[(size_t)r * k + 1] = 1; }
    for (size_t i = 0; i < (size_t)rows * blocks; i++) ws[i] = (__fp16)1.0f;
    float *xf = s.xfac.contents;
    for (size_t i = 0; i < (size_t)cols * blocks; i++) xf[i] = 1.0f;
    Var vs[] = {raw(F32, I8, F32, 64, 32, 4, cols), blk(F32, I8, F32, 64, 32, 4, 32, 1, cols),
                raw(F16, I8, F32, 64, 32, 4, cols), blk(F16, I8, F32, 64, 32, 4, 32, 1, cols)};
    build(vs, 4);
    for (int test = 0; test < 2; test++)
        for (int i = 0; i < 4; i++) {
            if (test == 1 && vs[i].tx == F16) continue;
            __fp16 *xh = s.xh.contents; float *x32 = s.xf32.contents;
            memset(xh, 0, (size_t)cols * k * 2); memset(x32, 0, (size_t)cols * k * 4);
            for (uint32_t c = 0; c < cols; c++) {
                const float e = ldexpf(1.0f, -(int)(8 + c / 2));
                if (test == 0) { x32[(size_t)c * k] = 1; x32[(size_t)c * k + 1] = e; xh[(size_t)c * k] = 1; xh[(size_t)c * k + 1] = (__fp16)e; }
                else x32[(size_t)c * k] = 1 + e;
            }
            @autoreleasepool {
                id<MTLCommandBuffer> cb = [queue commandBuffer];
                id<MTLComputeCommandEncoder> enc = [cb computeCommandEncoder];
                encode(enc, &vs[i], &s, 0);
                [enc endEncoding]; [cb commit]; [cb waitUntilCompleted];
            }
            const float *y = s.y.contents;
            int kept = 0;
            for (uint32_t c = 0; c < cols; c += 2) {
                const float want = 1 + ldexpf(1.0f, -(int)(8 + c / 2));
                int all = 1;
                for (uint32_t r = 0; r < rows; r++) all &= y[(size_t)c * rows + r] == want;
                if (all) kept = 8 + c / 2; else break;
            }
            printf("%-34s %s: 1 + 2^-e exact for every e up to %d (of 8..23)\n", vs[i].name,
                   test == 0 ? "sum of 1 and 2^-e   " : "product (1 + 2^-e)*1", kept);
        }
}

static void mode_sweep(uint32_t rows, uint32_t k) {
    Set s; memset((void *)&s, 0, sizeof s);
    fill_set(&s, rows, k, 0);
    Var vs[64]; int n = 0;
    const int cols[] = {8, 32, 64};
    for (int c = 0; c < 3; c++) {
        const int tms[] = {32, 64, 128}, gs[] = {1, 2, 4};
        for (int a = 0; a < 3; a++)
            for (int b = 0; b < 3; b++) {
                if (tms[a] / gs[b] < 16 && cols[c] < 16) continue;
                vs[n++] = blk(I8, I8, I32, tms[a], tile_n(cols[c]), gs[b], 32, 1, cols[c]);
            }
    }
    build(vs, n);
    measure(vs, n, &s);
    report(vs, n, &s);
}

static void mode_time(uint32_t rows, uint32_t k, int tm, int g) {
    Set s; memset((void *)&s, 0, sizeof s);
    fill_set(&s, rows, k, 1);
    Var vs[160]; int n = 0;
    const int widths[] = {1, 2, 4, 8, 16, 32, 64};
    for (int i = 0; i < 7; i++) vs[n++] = spec(widths[i]);
    const int cols[] = {8, 16, 24, 32, 48, 64, 96, 128, 192, 256};
    for (int i = 0; i < 10; i++) {
        vs[n++] = blk(I8, I8, I32, tm, tile_n(cols[i]), g, 32, 1, cols[i]);
        if (cols[i] >= 16) vs[n++] = blk(I8, I8, I32, 32, tile_n(cols[i]), 4, 32, 1, cols[i]);   // the sweep's best for wide tiles
    }
    const int few[] = {8, 32, 64, 128, 256};
    for (int i = 0; i < 5; i++) {
        vs[n++] = blk(I8, I8, I32, tm, tile_n(few[i]), g, 32, 0, few[i]);   // no column factor
        vs[n++] = blk(I8, I8, I32, tm, tile_n(few[i]), g, 128, 1, few[i]);  // K slices of 128
        vs[n++] = raw(I8, I8, I32, tm, tile_n(few[i]), g, few[i]);         // whole K, no scales
        vs[n++] = blk(F16, I8, F32, tm, tile_n(few[i]), g, 32, 1, few[i]);
        vs[n++] = raw(F16, I8, F32, tm, tile_n(few[i]), g, few[i]);
        vs[n++] = raw(F16, F16, F32, tm, tile_n(few[i]), g, few[i]);       // the FP16 route's operands
        vs[n++] = blk(F32, I8, F32, tm, tile_n(few[i]), g, 32, 1, few[i]);  // float activations, int8 weights
        vs[n++] = raw(F32, I8, F32, tm, tile_n(few[i]), g, few[i]);
    }
    build(vs, n);
    printf("rows %u, k %u, %d matrices of %.1f MB (8-bit values and scales), tile rows %d, SIMD groups %d\n",
           rows, k, NMAT, rows * (double)k * 34 / 32 * 1e-6, tm, g);
    measure(vs, n, &s);
    report(vs, n, &s);
}

// The few variants the verdict needs, on one shape (default: the FFN gate,
// 12288 rows x 4096 columns): the float kernel at 1, 8, 16, 32 positions; the
// int8 path with and without its scale stage; half x int8 against the FP16
// route's half x half, also at the prefill's wide column blocks.
static void mode_focus(uint32_t rows, uint32_t k) {
    Set s; memset((void *)&s, 0, sizeof s);
    fill_set(&s, rows, k, 1);
    Var vs[64]; int n = 0;
    const int widths[] = {1, 8, 16, 32};
    for (int i = 0; i < 4; i++) vs[n++] = spec(widths[i]);
    const int cols[] = {8, 16, 32, 64};
    for (int i = 0; i < 4; i++) {
        const int c = cols[i];
        vs[n++] = blk(I8, I8, I32, c == 8 ? 64 : 32, tile_n(c), 4, 32, 1, c);   // with the scale stage
        vs[n++] = raw(I8, I8, I32, 64, tile_n(c), 4, c);                         // no scale stage, whole K
        if (c <= 32) vs[n++] = blk(F16, I8, F32, c == 8 ? 64 : 32, tile_n(c), 4, 32, 1, c);
    }
    const int wide[] = {32, 64, 128, 256};
    for (int i = 0; i < 4; i++) {
        vs[n++] = raw(F16, I8, F32, 64, tile_n(wide[i]), 4, wide[i]);
        vs[n++] = raw(F16, F16, F32, 64, tile_n(wide[i]), 4, wide[i]);
    }
    build(vs, n);
    printf("rows %u, k %u, %d matrices of %.1f MB (8-bit values and scales)\n", rows, k, NMAT, rows * (double)k * 34 / 32 * 1e-6);
    measure(vs, n, &s);
    report(vs, n, &s);
}

// The FP32 unit's rate and the scale stage again, on the FFN gate shape:
// raw float x float (FP32 weights, four bytes each), raw and blocked
// float x int8, blocked half x int8 and int8 x int8, at 8, 16 and 32 columns,
// next to the float kernel and raw int8 as anchors between runs.
static void mode_fp32(void) {
    Set s; memset((void *)&s, 0, sizeof s);
    fill_set(&s, 12288, 4096, 2);
    Var vs[64]; int n = 0;
    const int widths[] = {8, 16, 32};
    for (int i = 0; i < 3; i++) vs[n++] = spec(widths[i]);
    for (int i = 0; i < 3; i++) {
        const int c = widths[i], tm = c == 8 ? 64 : 32;
        vs[n++] = raw(I8, I8, I32, 64, tile_n(c), 4, c);
        vs[n++] = raw(F32, F32, F32, 64, tile_n(c), 4, c);
        vs[n++] = raw(F32, I8, F32, 64, tile_n(c), 4, c);
        vs[n++] = blk(F32, I8, F32, tm, tile_n(c), 4, 32, 1, c);
        vs[n++] = blk(F16, I8, F32, tm, tile_n(c), 4, 32, 1, c);
        vs[n++] = blk(I8, I8, I32, tm, tile_n(c), 4, 32, 1, c);
    }
    build(vs, n);
    printf("rows 12288, k 4096, %d matrices of 53.5 MB (8-bit values and scales; FP32 copies 201 MB)\n", NMAT);
    measure(vs, n, &s);
    report(vs, n, &s);
}

// The hand-loaded FP32 form (imm_hand) at 8 and 16 columns on the FFN gate
// shape, against lwie_spec_down; then each kernel's error on matrix 0 against
// a Float64 reference (first 512 rows), as max |y - ref| / sum |terms|.
static double hand_error(const Var *v, Set *s) {
    @autoreleasepool {
        id<MTLCommandBuffer> cb = [queue commandBuffer];
        id<MTLComputeCommandEncoder> enc = [cb computeCommandEncoder];
        encode(enc, v, s, 0);
        [enc endEncoding]; [cb commit]; [cb waitUntilCompleted];
    }
    const uint32_t rows = s->rows, k = s->k, blocks = k / 32;
    const int8_t *q = s->wq[0].contents;
    const __fp16 *sc = (const __fp16 *)((const uint8_t *)s->wq[0].contents + (size_t)rows * k);
    const float *x = s->xf32.contents, *y = s->y.contents;
    double worst = 0;
    for (int c = 0; c < v->cols; c++)
        for (uint32_t r = 0; r < 512; r++) {
            double ref = 0, mag = 0;
            for (uint32_t b = 0; b < blocks; b++) {
                // imm_hand: row-major values, scales [b][row]; lwie_spec_down: tiled planes
                const size_t idx = v->kind == SPEC ? ((size_t)(r / 4) * blocks + b) * 4 + r % 4 : (size_t)b * rows + r;
                const int8_t *qb = v->kind == SPEC ? q + idx * 32 : q + (size_t)r * k + b * 32;
                const double sb = (double)sc[idx];
                for (int j = 0; j < 32; j++) {
                    const double t = sb * qb[j] * x[(size_t)c * k + b * 32 + j];
                    ref += t; mag += fabs(t);
                }
            }
            const double e = fabs(y[(size_t)c * rows + r] - ref) / mag;
            if (e > worst) worst = e;
        }
    return worst;
}

static void mode_hand(void) {
    Set s; memset((void *)&s, 0, sizeof s);
    fill_set(&s, 12288, 4096, 0);
    Var vs[12]; int n = 0;
    vs[n++] = spec(8); vs[n++] = spec(16);
    // row tiles, column tiles, accumulator sets (the error needs 4 or a stride; 1 and 2 show what they cost)
    const int cfg[][3] = {{2, 1, 4}, {2, 1, 1}, {4, 1, 1}, {4, 1, 2}, {2, 1, 2}, {2, 2, 1}, {2, 2, 2}, {4, 2, 1}};
    for (int i = 0; i < 8; i++) vs[n++] = (Var){.kind = HAND, .tm = cfg[i][0], .tn = cfg[i][1], .kb = cfg[i][2], .cols = 8 * cfg[i][1]};
    build(vs, n);
    printf("rows 12288, k 4096, %d matrices of 53.5 MB\n", NMAT);
    measure(vs, n, &s);
    report(vs, n, &s);
    for (int i = 0; i < n; i++) printf("%-34s max |y - ref| / sum|terms| over 512 rows: %.3g\n", vs[i].name, hand_error(&vs[i], &s));
}

int main(int argc, char **argv) {
    @autoreleasepool {
        dev = MTLCreateSystemDefaultDevice();
        queue = [dev newCommandQueue];
        printf("device %s, Apple10 %d, Metal4 %d\n", dev.name.UTF8String,
               [dev supportsFamily:MTLGPUFamilyApple10], [dev supportsFamily:MTLGPUFamilyMetal4]);
        const char *m = argc > 1 ? argv[1] : "check";
        if (!strcmp(m, "types")) mode_types();
        else if (!strcmp(m, "check")) mode_check();
        else if (!strcmp(m, "bits")) mode_bits();
        else if (!strcmp(m, "sweep") && argc > 3) mode_sweep(atoi(argv[2]), atoi(argv[3]));
        else if (!strcmp(m, "time") && argc > 3) mode_time(atoi(argv[2]), atoi(argv[3]), argc > 4 ? atoi(argv[4]) : 64, argc > 5 ? atoi(argv[5]) : 4);
        else if (!strcmp(m, "fp32")) mode_fp32();
        else if (!strcmp(m, "hand")) mode_hand();
        else if (!strcmp(m, "focus")) mode_focus(argc > 3 ? atoi(argv[2]) : 12288, argc > 3 ? atoi(argv[3]) : 4096);
        else if (!strcmp(m, "time2")) { mode_time(12288, 4096, 64, 4); mode_time(4096, 12288, 64, 4); }
        else { fprintf(stderr, "usage: imm types | check | bits | sweep R K | time R K [tile_rows simd_groups] | time2 | focus [R K] | fp32 | hand\n"); return 2; }
    }
    return 0;
}

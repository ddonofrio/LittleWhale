#include <metal_stdlib>
#include <metal_tensor>
#include <MetalPerformancePrimitives/MetalPerformancePrimitives.h>
using namespace metal;
using namespace mpp::tensor_ops;

kernel void lwie_prefill_half_weight(device const uchar *src [[buffer(0)]],device half4 *dst [[buffer(1)]],
 constant uint4 &p [[buffer(2)]],uint i [[thread_position_in_grid]]) {
    const uint rows=p.x,blocks=p.y,layout=p.z,block=i/8,row=block/blocks,b=block%blocks,sub=i%8;
    const uint index=layout==2 ? (row/4*blocks+b)*4+row%4 : row*blocks+b;
    const device uchar *q=layout==0 ? src+index*34+2 : src+index*32;
    const device uchar *s=layout==0 ? src+index*34 : src+rows*blocks*32+index*2;
    const float d=float(as_type<half>(ushort(ushort(s[0])|ushort(s[1])<<8)));
    dst[i]=half4(float4(char4(*((device const packed_char4 *)(q+sub*4))))*d);
}

struct LwieDenseParameters {uint m,blocks,xs,ys,nt;};
template<int M,int N,int G>
static inline void prefill_half_project(device half *w, device half *x, device float *y,
                                       constant LwieDenseParameters &p, uint group) {
    const int k=p.blocks*32,m=p.m,n=p.nt*32,xs=p.xs,ys=p.ys;
    const uint row=group/(n/N)*M,pos=group%(n/N)*N;
    auto X=tensor(x,dextents<int,2>(k,n),array<int,2>{1,xs});
    auto W=tensor(w,dextents<int,2>(k,m),array<int,2>{1,k});
    auto Y=tensor(y,dextents<int,2>(m,n),array<int,2>{1,ys});
    auto A=X.slice(0,pos);
    auto B=W.slice(0,row);
    auto C=Y.slice(row,pos);
    matmul2d<matmul2d_descriptor(N,M,static_cast<int>(dynamic_extent),false,true,false),
             execution_simdgroups<G>> op;
    auto accum=op.template get_destination_cooperative_tensor<decltype(A),decltype(B),float>();
    op.run(A,B,accum);
    accum.store(C);
}

kernel void lwie_prefill_half_projection(device half *w [[buffer(0)]],device half *x [[buffer(1)]],
    device float *y [[buffer(2)]],constant LwieDenseParameters &p [[buffer(3)]],
    uint group [[threadgroup_position_in_grid]]) {
    prefill_half_project<64,32,4>(w,x,y,p,group);
}

kernel void lwie_prefill_half_tile64(device half *w [[buffer(0)]],device half *x [[buffer(1)]],
    device float *y [[buffer(2)]],constant LwieDenseParameters &p [[buffer(3)]],
    uint group [[threadgroup_position_in_grid]]) {
    prefill_half_project<64,64,2>(w,x,y,p,group);
}

kernel void lwie_prefill_half_tile128x32(device half *w [[buffer(0)]],device half *x [[buffer(1)]],
    device float *y [[buffer(2)]],constant LwieDenseParameters &p [[buffer(3)]],
    uint group [[threadgroup_position_in_grid]]) {
    prefill_half_project<128,32,4>(w,x,y,p,group);
}

kernel void lwie_prefill_half_input(device const float4 *x [[buffer(0)]],device half4 *out [[buffer(1)]],constant uint4 &p [[buffer(2)]],uint i [[thread_position_in_grid]]) {
    const uint k=p.x/4,xs=p.y/4;
    out[i]=half4(x[(i/k)*xs+i%k]);
}

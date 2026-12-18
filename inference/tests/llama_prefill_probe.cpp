#include "llama.h"
#include <algorithm>
#include <chrono>
#include <fstream>
#include <iostream>
#include <stdexcept>
#include <string>
#include <sstream>
#include <vector>

struct Stats {
    bool force;
    size_t nodes = 0;
    size_t rejected = 0;
    size_t converted_weight_request_rejected = 0;
    size_t default_f32 = 0;
};

static bool eval_cb(ggml_tensor* t, bool ask, void* data) {
    auto& s = *static_cast<Stats*>(data);
    if (!ask) return true;
    if (t->op != GGML_OP_MUL_MAT || !t->src[0] || t->src[0]->type != GGML_TYPE_Q8_0) return false;
    ++s.nodes;
    if (ggml_prec_get_src(t,0)==GGML_PREC_F32 && ggml_prec_get_src(t,1)==GGML_PREC_F32) ++s.default_f32;
    if (s.force) {
        const auto src0 = ggml_prec_set_src(t, GGML_PREC_F32, 0);
        const auto src1 = ggml_prec_set_src(t, GGML_PREC_F32, 1);
        const auto acc = ggml_prec_set_acc(t, GGML_PREC_F32);
        if (!src0) ++s.converted_weight_request_rejected;
        if (!src1 || !acc) ++s.rejected;
    }
    return false;
}

int main(int argc, char** argv) {
    if (argc != 4) return 64;
    std::ifstream input(argv[2]);
    std::string raw((std::istreambuf_iterator<char>(input)),{});
    for (char& ch : raw) if (ch=='[' || ch==']' || ch==',') ch=' ';
    std::istringstream parser(raw);
    std::vector<llama_token> ids;
    for (llama_token t; parser>>t;) ids.push_back(t);
    if (ids.size()!=3000 && ids.size()!=6000) return 65;
    llama_backend_init();
    auto mp = llama_model_default_params();
    mp.n_gpu_layers = 99;
    auto model = llama_model_load_from_file(argv[1], mp);
    if (!model) return 66;
    Stats stats{std::string(argv[3]) == "fp32"};
    auto cp = llama_context_default_params();
    cp.n_ctx=static_cast<uint32_t>(ids.size())+100; cp.n_batch=2048; cp.n_ubatch=512; cp.n_threads=5; cp.n_threads_batch=5;
    cp.type_k=GGML_TYPE_F16; cp.type_v=GGML_TYPE_F16;
    cp.cb_eval=eval_cb; cp.cb_eval_user_data=&stats;
    auto ctx = llama_init_from_model(model,cp);
    if (!ctx) return 67;
    const auto start = std::chrono::steady_clock::now();
    for (size_t pos=0; pos<ids.size();) {
        const auto n = static_cast<int32_t>(std::min<size_t>(cp.n_batch,ids.size()-pos));
        if (llama_decode(ctx,llama_batch_get_one(ids.data()+pos,n))!=0) return 68;
        pos+=n;
    }
    llama_synchronize(ctx);
    const auto* logits=llama_get_logits_ith(ctx,-1);
    const auto max=std::max_element(logits,logits+llama_vocab_n_tokens(llama_model_get_vocab(model)));
    const auto ms=std::chrono::duration<double,std::milli>(std::chrono::steady_clock::now()-start).count();
    std::cout << "LLAMA_PROBE prefill_ms=" << ms << " first=" << (max-logits)
              << " nodes=" << stats.nodes << " previously_f32=" << stats.default_f32
              << " rejected=" << stats.rejected
              << " weight_request_rejected=" << stats.converted_weight_request_rejected << " mode=" << argv[3] << std::endl;
    llama_free(ctx);
    llama_model_free(model);
    llama_backend_free();
    return !stats.nodes || stats.rejected;
}

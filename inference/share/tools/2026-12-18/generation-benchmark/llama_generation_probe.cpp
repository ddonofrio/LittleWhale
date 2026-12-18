// Greedy generation from exact token IDs with stock llama.cpp settings.
// Usage: llama-generation-probe MODEL.gguf IDS.json N_PREDICT
// Context parameters stay at the library defaults (FP16 K/V, automatic Flash
// Attention, 2,048-ID logical batches of 512-ID microbatches) except the
// context size and enabled perf counters; all layers are offloaded. Like the
// stock tools it first decodes BOS and EOS once and clears the memory
// (common_init_from_params' warm-up). No chat template, no BOS in the prompt.
#include "llama.h"
#include <algorithm>
#include <chrono>
#include <fstream>
#include <iostream>
#include <sstream>
#include <string>
#include <vector>

using Clock = std::chrono::steady_clock;

static double ms_since(Clock::time_point start) {
    return std::chrono::duration<double, std::milli>(Clock::now() - start).count();
}

int main(int argc, char** argv) {
    if (argc != 4) return 64;
    std::ifstream input(argv[2]);
    std::string raw((std::istreambuf_iterator<char>(input)), {});
    for (char& ch : raw) if (ch == '[' || ch == ']' || ch == ',') ch = ' ';
    std::istringstream parser(raw);
    std::vector<llama_token> ids;
    for (llama_token t; parser >> t;) ids.push_back(t);
    const int n_predict = std::stoi(argv[3]);
    if (ids.empty() || n_predict < 1) return 65;

    llama_backend_init();
    auto mp = llama_model_default_params();
    mp.n_gpu_layers = 999;
    auto* model = llama_model_load_from_file(argv[1], mp);
    if (!model) return 66;
    const int n_vocab = llama_vocab_n_tokens(llama_model_get_vocab(model));
    auto cp = llama_context_default_params();
    cp.n_ctx = static_cast<uint32_t>(ids.size() + n_predict);
    cp.no_perf = false;
    auto* ctx = llama_init_from_model(model, cp);
    if (!ctx) return 67;
    {
        const auto* vocab = llama_model_get_vocab(model);
        std::vector<llama_token> warm;
        if (llama_vocab_bos(vocab) != LLAMA_TOKEN_NULL) warm.push_back(llama_vocab_bos(vocab));
        if (llama_vocab_eos(vocab) != LLAMA_TOKEN_NULL) warm.push_back(llama_vocab_eos(vocab));
        if (warm.empty()) warm.push_back(0);
        if (llama_decode(ctx, llama_batch_get_one(warm.data(), static_cast<int32_t>(warm.size()))) != 0) return 70;
        llama_memory_clear(llama_get_memory(ctx), true);
        llama_synchronize(ctx);
        llama_perf_context_reset(ctx);
    }
    auto argmax = [&]() {
        const float* logits = llama_get_logits_ith(ctx, -1);
        return static_cast<llama_token>(std::max_element(logits, logits + n_vocab) - logits);
    };

    std::vector<llama_token> out;
    std::cerr << "PROBE_PROMPT_START" << std::endl;
    const auto start = Clock::now();
    for (size_t pos = 0; pos < ids.size();) {
        const auto n = static_cast<int32_t>(std::min<size_t>(cp.n_batch, ids.size() - pos));
        if (llama_decode(ctx, llama_batch_get_one(ids.data() + pos, n)) != 0) return 68;
        pos += n;
    }
    out.push_back(argmax());
    const double first_ms = ms_since(start);
    std::cerr << "PROBE_DECODE_START" << std::endl;
    const auto decode_start = Clock::now();
    while (static_cast<int>(out.size()) < n_predict) {
        llama_token id = out.back();
        if (llama_decode(ctx, llama_batch_get_one(&id, 1)) != 0) return 69;
        out.push_back(argmax());
    }
    const double decode_ms = ms_since(decode_start);
    std::cerr << "PROBE_DECODE_END" << std::endl;
    const auto perf = llama_perf_context(ctx);

    std::cout << "LLAMA_GEN first_token_ms=" << first_ms << " decode_ms=" << decode_ms
              << " decode_tokens=" << out.size() - 1 << " perf_prompt_ms=" << perf.t_p_eval_ms
              << " perf_prompt_tokens=" << perf.n_p_eval << " perf_eval_ms=" << perf.t_eval_ms
              << " perf_eval_tokens=" << perf.n_eval << " input_tokens=" << ids.size() << std::endl;
    std::cout << "output_ids=[";
    for (size_t i = 0; i < out.size(); ++i) std::cout << (i ? ", " : "") << out[i];
    std::cout << "]" << std::endl;
    llama_free(ctx);
    llama_model_free(model);
    llama_backend_free();
    return 0;
}

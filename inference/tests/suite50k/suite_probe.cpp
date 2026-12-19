// Two-request driver for stock llama.cpp (tag b13368), built against its libraries.
//
//   suite-probe chat     MODEL            JSON lines on stdin, one answer per line on stdout:
//                                         {"op":"tokenize","text":T}           -> {"ids":[...]}
//                                         {"op":"detokenize","ids":[...]}      -> {"text":T}
//                                         {"op":"chat","content":C,"tools":[...]} -> {"ids":[...],"prompt":P,...}
//   suite-probe prefill  MODEL CONFIG     process the two prompts (see README), write the result JSON
//   suite-probe generate MODEL CONFIG     generate from the kept state, write the result JSON
//
// "chat" renders a single user message with the model's own chat template (the GGUF's Jinja template,
// through common_chat_templates_apply, as llama-server does) and tokenizes it the way llama-server's
// tokenize_chat_prompt does: template parts with special tokens parsed, user input without.
//
// The context is created with the library defaults (F16 K/V, automatic Flash Attention, per-sequence
// K/V streams) except n_ctx, n_batch, n_ubatch, n_seq_max = 2 and perf counters on; all layers on Metal.
// Like the stock tools, a warm-up decode of BOS/EOS runs first and the memory is then cleared.
#include "llama.h"
#include "chat.h"
#include "common.h"
#include "sampling.h"
#include <nlohmann/json.hpp>

#include <algorithm>
#include <chrono>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <iostream>
#include <stdexcept>
#include <string>
#include <vector>

using json = nlohmann::ordered_json;
using Clock = std::chrono::steady_clock;

static double ms_between(Clock::time_point a, Clock::time_point b) {
    return std::chrono::duration<double, std::milli>(b - a).count();
}

static json read_json(const std::string & path) {
    std::ifstream in(path);
    if (!in) throw std::runtime_error("cannot read " + path);
    return json::parse(in);
}

static void write_json(const std::string & path, const json & value) {
    std::ofstream out(path);
    out << value.dump(1) << "\n";
    if (!out) throw std::runtime_error("cannot write " + path);
}

static void write_bytes(const std::string & path, const void * data, size_t size) {
    FILE * f = fopen(path.c_str(), "wb");
    if (!f || fwrite(data, 1, size, f) != size || fclose(f) != 0) throw std::runtime_error("cannot write " + path);
}

static std::vector<uint8_t> read_bytes(const std::string & path) {
    FILE * f = fopen(path.c_str(), "rb");
    if (!f) throw std::runtime_error("cannot read " + path);
    fseek(f, 0, SEEK_END);
    const long size = ftell(f);
    fseek(f, 0, SEEK_SET);
    std::vector<uint8_t> data(size);
    if (fread(data.data(), 1, size, f) != (size_t) size) throw std::runtime_error("short read " + path);
    fclose(f);
    return data;
}

// ---------------------------------------------------------------------------------------------- chat

static int run_chat(const char * model_path) {
    llama_backend_init();
    auto mp = llama_model_default_params();
    mp.vocab_only = true;
    llama_model * model = llama_model_load_from_file(model_path, mp);
    if (!model) return 66;
    const llama_vocab * vocab = llama_model_get_vocab(model);
    auto templates = common_chat_templates_init(model, "");

    std::string line;
    while (std::getline(std::cin, line)) {
        if (line.empty()) continue;
        const json req = json::parse(line);
        json ans;
        const std::string op = req.at("op");
        if (op == "tokenize") {
            ans["ids"] = common_tokenize(vocab, req.at("text").get<std::string>(), false, false);
        } else if (op == "detokenize") {
            ans["text"] = common_detokenize(vocab, req.at("ids").get<std::vector<llama_token>>(), true);
        } else if (op == "chat") {
            common_chat_templates_inputs inputs;
            common_chat_msg msg;
            msg.role = "user";
            msg.content = req.at("content");
            inputs.messages.push_back(msg);
            inputs.add_generation_prompt = true;
            inputs.use_jinja = true;
            if (req.contains("enable_thinking")) inputs.enable_thinking = req.at("enable_thinking");
            for (const auto & t : req.value("tools", json::array())) {
                common_chat_tool tool;
                tool.name = t.at("name");
                tool.description = t.at("description");
                tool.parameters = t.at("parameters").dump();
                inputs.tools.push_back(tool);
            }
            const auto params = common_chat_templates_apply(templates.get(), inputs);
            std::vector<llama_token> ids;
            if (llama_vocab_get_add_bos(vocab)) ids.push_back(llama_vocab_bos(vocab));
            json parts = json::array();
            for (const auto & part : params.prompt.parts) {
                auto tmp = common_tokenize(vocab, part.text, false, !part.is_input());
                ids.insert(ids.end(), tmp.begin(), tmp.end());
                parts.push_back({{"input", part.is_input()}, {"chars", part.text.size()}, {"ids", tmp.size()}});
            }
            if (llama_vocab_get_add_eos(vocab)) ids.push_back(llama_vocab_eos(vocab));
            ans["ids"] = ids;
            ans["prompt"] = params.prompt.str();
            ans["parts"] = parts;
            ans["generation_prompt"] = params.generation_prompt;
            ans["supports_thinking"] = params.supports_thinking;
            ans["thinking_start_tag"] = params.thinking_start_tag;
            ans["add_bos"] = llama_vocab_get_add_bos(vocab);
            ans["add_eos"] = llama_vocab_get_add_eos(vocab);
        } else {
            throw std::runtime_error("unknown op " + op);
        }
        std::cout << ans.dump(-1, ' ', false, json::error_handler_t::replace) << std::endl;
    }
    llama_model_free(model);
    llama_backend_free();
    return 0;
}

// ------------------------------------------------------------------------------------------ engine

struct Engine {
    llama_model * model = nullptr;
    llama_context * ctx = nullptr;
    int n_vocab = 0;
    int n_batch = 0;
    json config;

    Engine(const char * model_path, const json & cfg) : config(cfg) {
        llama_backend_init();
        auto mp = llama_model_default_params();
        mp.n_gpu_layers = 999;
        model = llama_model_load_from_file(model_path, mp);
        if (!model) throw std::runtime_error("model load failed");
        n_vocab = llama_vocab_n_tokens(llama_model_get_vocab(model));
        auto cp = llama_context_default_params();
        cp.n_ctx = cfg.at("n_ctx");
        cp.n_seq_max = 2;
        if (cfg.contains("n_batch")) cp.n_batch = cfg.at("n_batch");
        if (cfg.contains("n_ubatch")) cp.n_ubatch = cfg.at("n_ubatch");
        cp.no_perf = false;
        ctx = llama_init_from_model(model, cp);
        if (!ctx) throw std::runtime_error("context init failed");
        n_batch = (int) llama_n_batch(ctx);
        const llama_vocab * vocab = llama_model_get_vocab(model);
        std::vector<llama_token> warm;
        if (cfg.contains("warm_ids")) {
            warm = cfg.at("warm_ids").get<std::vector<llama_token>>();
        } else {
            if (llama_vocab_bos(vocab) != LLAMA_TOKEN_NULL) warm.push_back(llama_vocab_bos(vocab));
            if (llama_vocab_eos(vocab) != LLAMA_TOKEN_NULL) warm.push_back(llama_vocab_eos(vocab));
        }
        if (warm.empty()) warm.push_back(0);
        if (llama_decode(ctx, llama_batch_get_one(warm.data(), (int32_t) warm.size())) != 0)
            throw std::runtime_error("warm-up failed");
        clear();
    }

    ~Engine() {
        llama_free(ctx);
        llama_model_free(model);
        llama_backend_free();
    }

    void clear() {
        llama_memory_clear(llama_get_memory(ctx), true);
        llama_synchronize(ctx);
        llama_perf_context_reset(ctx);
    }

    json context_info() const {
        return {{"n_ctx", llama_n_ctx(ctx)}, {"n_ctx_seq", llama_n_ctx_seq(ctx)}, {"n_batch", llama_n_batch(ctx)},
                {"n_ubatch", llama_n_ubatch(ctx)}, {"n_seq_max", llama_n_seq_max(ctx)}};
    }

    json perf() const {
        const auto p = llama_perf_context(ctx);
        return {{"t_p_eval_ms", p.t_p_eval_ms}, {"n_p_eval", p.n_p_eval}, {"t_eval_ms", p.t_eval_ms},
                {"n_eval", p.n_eval}};
    }
};

static llama_token argmax(const float * logits, int n) {
    return (llama_token) (std::max_element(logits, logits + n) - logits);
}

// ----------------------------------------------------------------------------------------- prefill

// Processes the prompts of the listed sequences together, starting from empty memory.
// mode "interleaved": every batch carries an equal share of each unfinished prompt.
// mode "sequential": every batch is filled from the first unfinished prompt, as llama-server fills it.
// Returns timings; the last logits row of each sequence is stored into `last`.
struct PairClocks {
    Clock::time_point start;
    std::vector<double> prefill_start_ms{0., 0.};
    std::vector<double> logits_ready_ms{0., 0.};
};

static json process(Engine & e, const std::vector<std::vector<llama_token>> & prompts, const std::vector<int> & seqs,
                    const std::string & mode, std::vector<std::vector<float>> & last, PairClocks * clocks = nullptr) {
    e.clear();
    const size_t n = seqs.size();
    std::vector<size_t> done(n, 0);
    std::vector<double> first_ms(n, -1);
    std::vector<llama_token> first(n, -1);
    last.assign(n, {});
    llama_batch batch = llama_batch_init(e.n_batch, 0, 1);
    json batches = json::array();
    const auto start = Clock::now();
    if (clocks) clocks->start = start;
    while (true) {
        std::vector<size_t> live;
        for (size_t i = 0; i < n; ++i) if (done[i] < prompts[i].size()) live.push_back(i);
        if (live.empty()) break;
        batch.n_tokens = 0;
        std::vector<std::pair<size_t, int>> outputs;  // (sequence index, row in batch)
        auto add = [&](size_t i, size_t count) {
            if (clocks && count && done[i] == 0) clocks->prefill_start_ms[i] = ms_between(start, Clock::now());
            for (size_t k = 0; k < count; ++k) {
                const size_t pos = done[i] + k;
                const int row = batch.n_tokens++;
                batch.token[row] = prompts[i][pos];
                batch.pos[row] = (llama_pos) pos;
                batch.n_seq_id[row] = 1;
                batch.seq_id[row][0] = seqs[i];
                batch.logits[row] = pos + 1 == prompts[i].size();
                if (batch.logits[row]) outputs.emplace_back(i, row);
            }
            done[i] += count;
        };
        if (mode == "interleaved") {
            size_t budget = e.n_batch;
            for (size_t j = 0; j < live.size(); ++j) {
                const size_t share = budget / (live.size() - j);
                const size_t take = std::min(share, prompts[live[j]].size() - done[live[j]]);
                add(live[j], take);
                budget -= take;
            }
        } else if (mode == "sequential") {
            size_t budget = e.n_batch;
            for (size_t i : live) {
                const size_t take = std::min(budget, prompts[i].size() - done[i]);
                add(i, take);
                budget -= take;
                if (budget == 0) break;
            }
        } else {
            throw std::runtime_error("unknown mode " + mode);
        }
        const auto t0 = Clock::now();
        if (llama_decode(e.ctx, batch) != 0) throw std::runtime_error("prompt decode failed");
        for (auto [i, row] : outputs) {
            const float * logits = llama_get_logits_ith(e.ctx, row);  // synchronizes
            if (clocks) clocks->logits_ready_ms[i] = ms_between(start, Clock::now());
            else last[i].assign(logits, logits + e.n_vocab);
            first[i] = argmax(logits, e.n_vocab);
            first_ms[i] = ms_between(start, Clock::now());
        }
        llama_synchronize(e.ctx);
        if (!clocks) batches.push_back({{"tokens", batch.n_tokens}, {"ms", ms_between(t0, Clock::now())}});
    }
    const double total_ms = ms_between(start, Clock::now());
    llama_batch_free(batch);
    json r = {{"mode", mode}, {"total_ms", total_ms}, {"first_token_ms", first_ms}, {"first_token", first},
              {"tokens", 0}, {"perf", e.perf()}, {"batches", batches}};
    size_t total = 0;
    for (auto & p : prompts) total += p.size();
    r["tokens"] = total;
    return r;
}

static int run_prefill(const char * model_path, const char * config_path) {
    const json cfg = read_json(config_path);
    Engine e(model_path, cfg);
    const std::vector<llama_token> a = read_json(cfg.at("ids_a")).get<std::vector<llama_token>>();
    const std::vector<llama_token> b = read_json(cfg.at("ids_b")).get<std::vector<llama_token>>();
    const std::string state_dir = cfg.value("state_dir", "");
    json result = {{"context", e.context_info()}, {"phases", json::array()}};
    bool saved = false;
    for (const auto & phase : cfg.at("phases")) {
        const std::string kind = phase.at("kind");
        const std::string mode = phase.value("mode", "interleaved");
        std::vector<std::vector<float>> last;
        json r;
        if (kind == "pair") r = process(e, {a, b}, {0, 1}, mode, last);
        else if (kind == "alone-a") r = process(e, {a}, {0}, mode, last);
        else if (kind == "alone-b") r = process(e, {b}, {1}, mode, last);
        else throw std::runtime_error("unknown phase " + kind);
        r["kind"] = kind;
        if (kind == "pair" && !state_dir.empty() && !saved) {
            // Keep this state: the two sequences and their last logits rows.
            for (int s = 0; s < 2; ++s) {
                const size_t size = llama_state_seq_get_size(e.ctx, s);
                std::vector<uint8_t> data(size);
                if (llama_state_seq_get_data(e.ctx, data.data(), size, s) != size)
                    throw std::runtime_error("state copy failed");
                write_bytes(state_dir + "/seq" + std::to_string(s) + ".state", data.data(), size);
                write_bytes(state_dir + "/seq" + std::to_string(s) + ".logits", last[s].data(),
                            last[s].size() * sizeof(float));
                r["state_bytes"].push_back(size);
            }
            r["state_saved"] = true;
            saved = true;
        }
        std::cerr << "PHASE " << kind << " " << mode << " total_ms=" << r["total_ms"] << std::endl;
        result["phases"].push_back(r);
        write_json(cfg.at("out"), result);
    }
    return 0;
}

// ---------------------------------------------------------------------------------------- generate

struct Seq {
    int id;
    std::vector<uint8_t> state;
    std::vector<float> logits;
    size_t n_prompt;
};

// The sampler of one request: nullptr means greedy argmax over the logits row.
struct Sampler {
    common_sampler * smpl = nullptr;
    double ms = 0;
    ~Sampler() { if (smpl) common_sampler_free(smpl); }
};

static common_params_sampling sampling_params(const json & s) {
    common_params_sampling p;
    p.seed = s.at("seed");
    p.temp = s.at("temperature");
    p.top_k = s.at("top_k");
    p.top_p = s.at("top_p");
    p.min_p = s.at("min_p");
    p.penalty_present = s.at("presence_penalty");
    p.penalty_repeat = s.at("repetition_penalty");
    p.penalty_freq = s.value("frequency_penalty", 0.0f);
    p.penalty_last_n = s.value("penalty_last_n", 64);
    p.no_perf = false;
    return p;
}

// First token from the kept logits row, through the sampler chain itself.
static llama_token sample_row(Sampler & smp, const std::vector<float> & row) {
    if (!smp.smpl) return argmax(row.data(), (int) row.size());
    std::vector<llama_token_data> cand(row.size());
    for (size_t i = 0; i < row.size(); ++i) cand[i] = {(llama_token) i, row[i], 0.0f};
    llama_token_data_array arr = {cand.data(), cand.size(), -1, false};
    llama_sampler_apply(common_sampler_get(smp.smpl), &arr);
    const llama_token id = arr.data[arr.selected].id;
    common_sampler_accept(smp.smpl, id, true);
    return id;
}

// The k highest logits of a row, highest first, as [id, logit] pairs.
static json top_logits(const float * row, int n_vocab, int k) {
    std::vector<llama_token> ids(n_vocab);
    for (int t = 0; t < n_vocab; ++t) ids[t] = t;
    std::partial_sort(ids.begin(), ids.begin() + k, ids.end(),
                      [&](llama_token a, llama_token b) { return row[a] > row[b] || (row[a] == row[b] && a < b); });
    json out = json::array();
    for (int j = 0; j < k; ++j) out.push_back({ids[j], row[ids[j]]});
    return out;
}

// watch (optional): {"seq": S, "first": I, "last": J, "k": K} records the K highest logits of the row from
// which sequence S's generated token of index I..J is chosen (index 0 is the token from the kept row).
static json generate(Engine & e, std::vector<Seq *> seqs, const json & setting, int n_predict,
                     const json & watch = json()) {
    e.clear();
    for (Seq * s : seqs) {
        if (llama_state_seq_set_data(e.ctx, s->state.data(), s->state.size(), s->id) == 0)
            throw std::runtime_error("state restore failed");
    }
    llama_synchronize(e.ctx);
    llama_perf_context_reset(e.ctx);
    const bool greedy = setting.at("name") == "greedy";
    const size_t n = seqs.size();
    std::vector<Sampler> smp(n);
    if (!greedy) {
        for (size_t i = 0; i < n; ++i) {
            auto p = sampling_params(setting);
            p.seed = (uint32_t) setting.at("seed") + (uint32_t) seqs[i]->id;
            smp[i].smpl = common_sampler_init(e.model, p);
        }
    }
    std::vector<std::vector<llama_token>> out(n);
    json watched = json::array();
    auto watching = [&](size_t i) {
        const int index = (int) out[i].size();
        return !watch.is_null() && seqs[i]->id == watch.at("seq").get<int>() && index >= watch.at("first").get<int>()
               && index <= watch.at("last").get<int>();
    };
    for (size_t i = 0; i < n; ++i) {
        if (watching(i)) watched.push_back({{"index", 0}, {"top", top_logits(seqs[i]->logits.data(), e.n_vocab,
                                                                             watch.at("k"))}});
        out[i].push_back(sample_row(smp[i], seqs[i]->logits));
    }
    if (!greedy) for (auto & s : smp) llama_perf_sampler_reset(common_sampler_get(s.smpl));
    llama_batch batch = llama_batch_init((int) n, 0, 1);
    std::vector<double> step_ms;  // cumulative wall time after each step, from the first token
    std::vector<double> decode_ms, sample_ms;
    const auto start = Clock::now();
    for (int step = 1; step < n_predict; ++step) {
        batch.n_tokens = (int) n;
        for (size_t i = 0; i < n; ++i) {
            batch.token[i] = out[i].back();
            batch.pos[i] = (llama_pos) (seqs[i]->n_prompt + out[i].size() - 1);
            batch.n_seq_id[i] = 1;
            batch.seq_id[i][0] = seqs[i]->id;
            batch.logits[i] = true;
        }
        const auto t0 = Clock::now();
        if (llama_decode(e.ctx, batch) != 0) throw std::runtime_error("decode failed");
        llama_synchronize(e.ctx);
        const auto t1 = Clock::now();
        for (size_t i = 0; i < n; ++i) {
            llama_token id;
            const auto s0 = Clock::now();
            if (greedy) {
                id = argmax(llama_get_logits_ith(e.ctx, (int) i), e.n_vocab);
            } else {
                id = common_sampler_sample(smp[i].smpl, e.ctx, (int) i);
                common_sampler_accept(smp[i].smpl, id, true);
            }
            smp[i].ms += ms_between(s0, Clock::now());
            if (watching(i)) {  // outside the sampler timer, inside sample_ms: a run that watches is not a speed run
                watched.push_back({{"index", out[i].size()}, {"chosen", id},
                                   {"top", top_logits(llama_get_logits_ith(e.ctx, (int) i), e.n_vocab, watch.at("k"))}});
            }
            out[i].push_back(id);
        }
        const auto t2 = Clock::now();
        decode_ms.push_back(ms_between(t0, t1));
        sample_ms.push_back(ms_between(t1, t2));
        step_ms.push_back(ms_between(start, t2));
    }
    llama_batch_free(batch);
    json r = {{"seqs", json::array()}, {"step_ms", step_ms}, {"decode_ms", decode_ms}, {"sample_ms", sample_ms},
              {"perf", e.perf()}};
    if (!watch.is_null()) r["watched"] = watched;
    for (size_t i = 0; i < n; ++i) {
        json s = {{"seq", seqs[i]->id}, {"ids", out[i]}, {"sampler_wall_ms", smp[i].ms}};
        if (smp[i].smpl) {
            const auto p = llama_perf_sampler(common_sampler_get(smp[i].smpl));
            s["perf_sampler"] = {{"t_sample_ms", p.t_sample_ms}, {"n_sample", p.n_sample}};
            s["sampler_chain"] = common_sampler_print(smp[i].smpl);
            s["seed"] = common_sampler_get_seed(smp[i].smpl);
        }
        r["seqs"].push_back(s);
    }
    return r;
}

static int run_generate(const char * model_path, const char * config_path) {
    const json cfg = read_json(config_path);
    Engine e(model_path, cfg);
    const std::string dir = cfg.at("state_dir");
    Seq a{0, read_bytes(dir + "/seq0.state"), {}, cfg.at("n_prompt_a")};
    Seq b{1, read_bytes(dir + "/seq1.state"), {}, cfg.at("n_prompt_b")};
    for (Seq * s : {&a, &b}) {
        const auto raw = read_bytes(dir + "/seq" + std::to_string(s->id) + ".logits");
        s->logits.resize(raw.size() / sizeof(float));
        memcpy(s->logits.data(), raw.data(), raw.size());
    }
    const int n_predict = cfg.at("n_predict");
    json result = {{"context", e.context_info()}, {"setting", cfg.at("setting")}, {"runs", json::array()}};
    for (const auto & run : cfg.at("runs")) {
        const std::string kind = run.at("kind");
        std::vector<Seq *> seqs;
        if (kind == "pair") seqs = {&a, &b};
        else if (kind == "alone-a") seqs = {&a};
        else if (kind == "alone-b") seqs = {&b};
        else throw std::runtime_error("unknown run " + kind);
        json r = generate(e, seqs, cfg.at("setting"), n_predict, cfg.value("watch", json()));
        r["kind"] = kind;
        r["rep"] = run.at("rep");
        std::cerr << "RUN " << kind << " rep=" << run.at("rep") << " ms=" << r["step_ms"].back() << std::endl;
        result["runs"].push_back(r);
        write_json(cfg.at("out"), result);
    }
    return 0;
}

static int run_matched(const char * model_path, const char * config_path) {
    const json cfg = read_json(config_path);
    if (cfg.at("setting").at("name") != "greedy")
        throw std::runtime_error("matched probe currently supports greedy only");
    const std::vector<std::vector<llama_token>> prompts = {
        read_json(cfg.at("ids_a")).get<std::vector<llama_token>>(),
        read_json(cfg.at("ids_b")).get<std::vector<llama_token>>(),
    };
    const size_t count = cfg.at("n_predict");
    const size_t capacity = cfg.at("capacity");
    if (count < 2 || count > capacity)
        throw std::runtime_error("invalid output length");
    for (const auto & prompt : prompts)
        if (prompt.empty() || prompt.size() > capacity - count)
            throw std::runtime_error("prompt and output do not fit context");
    Engine e(model_path, cfg);
    if (llama_n_ctx_seq(e.ctx) != capacity) throw std::runtime_error("stock context capacity mismatch");
    llama_batch batch = llama_batch_init(2, 0, 1);
    batch.n_tokens = 2;
    std::vector<std::vector<llama_token>> ids(2);
    for (int s = 0; s < 2; ++s) {
        ids[s].reserve(count);
        batch.n_seq_id[s] = 1;
        batch.seq_id[s][0] = s;
        batch.logits[s] = true;
    }

    PairClocks clocks;
    std::vector<std::vector<float>> unused;
    const auto prompt = process(e, prompts, {0, 1}, cfg.at("schedule"), unused, &clocks);
    for (int s = 0; s < 2; ++s) ids[s].push_back(prompt.at("first_token").at(s));
    std::vector<double> last_ms(2);
    for (size_t step = 1; step < count; ++step) {
        for (int s = 0; s < 2; ++s) {
            batch.token[s] = ids[s].back();
            batch.pos[s] = (llama_pos) (prompts[s].size() + step - 1);
        }
        if (llama_decode(e.ctx, batch) != 0) throw std::runtime_error("pair decode failed");
        for (int s = 0; s < 2; ++s) {
            ids[s].push_back(argmax(llama_get_logits_ith(e.ctx, s), e.n_vocab));
            if (step + 1 == count) last_ms[s] = ms_between(clocks.start, Clock::now());
        }
    }
    llama_batch_free(batch);
    json requests = json::array();
    for (int s = 0; s < 2; ++s) {
        const auto first = prompt.at("first_token_ms").at(s);
        requests.push_back({{"prefill_start_ms", clocks.prefill_start_ms[s]}, {"prefill_end_ms", first},
                            {"logits_ready_ms", clocks.logits_ready_ms[s]}, {"first_ms", first},
                            {"last_ms", last_ms[s]}});
    }
    write_json(cfg.at("out"), {{"requests", requests}, {"output_ids", ids}, {"context", e.context_info()},
                               {"perf", e.perf()}});
    return 0;
}

int main(int argc, char ** argv) {
    try {
        const std::string cmd = argc > 1 ? argv[1] : "";
        if (cmd == "chat" && argc == 3) return run_chat(argv[2]);
        if (cmd == "prefill" && argc == 4) return run_prefill(argv[2], argv[3]);
        if (cmd == "generate" && argc == 4) return run_generate(argv[2], argv[3]);
        if (cmd == "matched" && argc == 4) return run_matched(argv[2], argv[3]);
        std::cerr << "usage: suite-probe chat MODEL | (prefill|generate|matched) MODEL CONFIG" << std::endl;
        return 64;
    } catch (const std::exception & ex) {
        std::cerr << "ERROR " << ex.what() << std::endl;
        return 1;
    }
}

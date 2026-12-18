//! Offline acceptance simulator: replays greedy dumps pass by pass with a
//! proposer and reports accepted tokens per pass and projected rates.
use std::{env, fs, io, process::ExitCode};
use lwie::propose::{Choice, NoProposer, Proposer, SuffixConfig, SuffixLookup};
use lwie::simulate::{replay, Costs, Dump, Oracle, Replay};

const USAGE: &str = "Usage: lwie-accept [--n 2,4,8,16] [--proposer suffix|none|oracle|all]
                   [--min-match K] [--alpha A] [--choice recent|frequent]
                   [--costs W:MS,W:MS,... | --costs-file FILE] [--histogram] [--time] DUMP.json...
Reports, per dump, proposer and n (positions per pass, anchor included):
passes, tokens emitted by passes (prefill's first token excluded), mean
emitted tokens per pass, share of passes with no proposal, accepted/proposed,
and projected tokens/s for each cost table. The two default tables are
PREDICTIONS from the code study R1, not measurements. --time instead
times the suffix proposer on the dumps joined into one sequence.";

fn invalid(message: &str) -> io::Error { io::Error::new(io::ErrorKind::InvalidInput, format!("{message}\n{USAGE}")) }

struct Options {
    widths: Vec<usize>,
    proposers: Vec<String>,
    config: SuffixConfig,
    costs: Vec<Costs>,
    histogram: bool,
    time: bool,
    dumps: Vec<String>,
}

fn options() -> io::Result<Options> {
    let mut o = Options { widths: vec![2, 4, 8, 16], proposers: vec!["suffix".into(), "oracle".into()],
        config: SuffixConfig::default(), costs: vec![Costs::predicted_short(), Costs::predicted_3000()],
        histogram: false, time: false, dumps: Vec::new() };
    let mut args = env::args().skip(1);
    while let Some(arg) = args.next() {
        let mut value = || args.next().ok_or_else(|| invalid(&format!("{arg} needs a value")));
        match arg.as_str() {
            "-h" | "--help" => { println!("{USAGE}"); std::process::exit(0) }
            "--n" => o.widths = value()?.split(',').map(|s| s.parse().ok().filter(|&n| n >= 1)
                .ok_or_else(|| invalid("Bad n"))).collect::<io::Result<_>>()?,
            "--proposer" => o.proposers = match value()?.as_str() {
                "all" => vec!["suffix".into(), "oracle".into(), "none".into()],
                p @ ("suffix" | "oracle" | "none") => vec![p.into()],
                _ => return Err(invalid("Unknown proposer")),
            },
            "--min-match" => o.config.min_match = value()?.parse().map_err(|_| invalid("Bad --min-match"))?,
            "--alpha" => o.config.alpha = value()?.parse().map_err(|_| invalid("Bad --alpha"))?,
            "--choice" => o.config.choice = match value()?.as_str() {
                "recent" => Choice::Recent, "frequent" => Choice::Frequent, _ => return Err(invalid("Bad --choice")),
            },
            "--costs" => o.costs.push(Costs::parse("given", &value()?)?),
            "--costs-file" => { let path = value()?; o.costs.push(Costs::parse(&path, &fs::read_to_string(&path)?)?) }
            "--histogram" => o.histogram = true,
            "--time" => o.time = true,
            _ if arg.starts_with("--") => return Err(invalid(&format!("Unknown option {arg}"))),
            _ => o.dumps.push(arg),
        }
    }
    if o.dumps.is_empty() { return Err(invalid("No dump given")); }
    Ok(o)
}

fn percentiles(mut ns: Vec<u128>) -> String {
    ns.sort_unstable();
    let at = |q: f64| ns[((ns.len() - 1) as f64 * q).round() as usize] as f64 / 1000.0;
    format!("median {:.2} µs, p10 {:.2}, p90 {:.2}, min {:.2}, max {:.2} ({} calls)",
        at(0.5), at(0.1), at(0.9), at(0.0), at(1.0), ns.len())
}

/// Time the proposer on one sequence made of every dump's prompt and output
/// in turn: each `observe` of one token, and `propose(15)` once the context
/// holds 5,500 to 6,500 tokens, both as one call and as the mean of 256
/// repeated calls at the same context (the timer ticks at about 42 ns, too
/// coarse for one call). Also times an empty interval, the timer's floor.
fn time(o: &Options) -> io::Result<()> {
    use std::{hint::black_box, time::Instant};
    let mut sequence = Vec::new();
    for path in &o.dumps {
        let dump = Dump::parse(&fs::read_to_string(path)?)?;
        sequence.extend(dump.prompt);
        sequence.extend(dump.output);
    }
    if sequence.len() < 6_500 { return Err(invalid("--time needs dumps that add up to 6,500 IDs")); }
    let mut p = SuffixLookup::new(o.config);
    let (mut observe, mut single, mut repeated, mut empty) = (Vec::new(), Vec::new(), Vec::new(), Vec::new());
    let (mut out, mut proposed) = (Vec::new(), 0);
    for (i, &id) in sequence[..6_500].iter().enumerate() {
        let t = Instant::now();
        p.observe(&[id]);
        observe.push(t.elapsed().as_nanos());
        if i + 1 >= 5_500 {
            let t = Instant::now();
            p.propose(black_box(15), &mut out);
            single.push(t.elapsed().as_nanos());
            proposed += out.len();
            let t = Instant::now();
            for _ in 0..256 { p.propose(black_box(15), &mut out); black_box(&out); }
            repeated.push(t.elapsed().as_nanos() / 256);
            let t = Instant::now();
            empty.push(t.elapsed().as_nanos());
        }
    }
    println!("observe one token, contexts 1 to 6,500:      {}", percentiles(observe));
    println!("propose(15) once, contexts 5,500 to 6,500:   {}; {proposed} IDs proposed", percentiles(single));
    println!("propose(15), mean of 256 at the same context: {}", percentiles(repeated));
    println!("empty interval (timer floor):               {}", percentiles(empty));
    Ok(())
}

fn run() -> io::Result<()> {
    let o = options()?;
    if o.time { return time(&o); }
    let c = o.config;
    println!("suffix: min_match={} alpha={} choice={:?}", c.min_match, c.alpha, c.choice);
    for (i, costs) in o.costs.iter().enumerate() { println!("tok/s[{i}]: {}", costs.label); }
    for path in &o.dumps {
        let dump = Dump::parse(&fs::read_to_string(path)?)?;
        println!("\n{} ({path}): prompt {} IDs, output {} IDs", dump.case, dump.prompt.len(), dump.output.len());
        print!("{:<8} {:>3} {:>6} {:>7} {:>9} {:>9} {:>11}", "proposer", "n", "passes", "emitted",
            "mean/pass", "declined", "acc/prop");
        for i in 0..o.costs.len() { print!(" {:>10}", format!("tok/s[{i}]")); }
        println!();
        for name in &o.proposers {
            for &n in &o.widths {
                let mut proposer: Box<dyn Proposer> = match name.as_str() {
                    "suffix" => Box::new(SuffixLookup::new(c)),
                    "oracle" => Box::new(Oracle::new(&dump.prompt, &dump.output)),
                    _ => Box::new(NoProposer),
                };
                let r: Replay = replay(&dump.prompt, &dump.output, proposer.as_mut(), n)?;
                print!("{name:<8} {n:>3} {:>6} {:>7} {:>9.3} {:>8.1}% {:>11}", r.passes, r.emitted,
                    r.mean_per_pass(), 100.0 * r.declined as f64 / r.passes.max(1) as f64,
                    format!("{}/{}", r.accepted, r.proposed));
                for costs in &o.costs { print!(" {:>10.2}", r.tokens_per_second(costs)?); }
                println!();
                if o.histogram {
                    let bars: Vec<String> = r.per_pass.iter().enumerate().skip(1)
                        .map(|(k, count)| format!("{k}:{count}")).collect();
                    println!("{:>12} emitted per pass {}", "", bars.join(" "));
                }
            }
        }
    }
    Ok(())
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => { eprintln!("lwie-accept: {error}"); ExitCode::FAILURE }
    }
}

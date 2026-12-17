use std::{io, process::ExitCode};

const USAGE: &str = "Usage: lwie MODEL.gguf (--word hello | --text \"En un lugar...\" | --ids ID,ID,...) [--max-tokens N]";

// Restricted Qwen3.5 pre-tokenization: ASCII letters, spaces and commas.
// The full Qwen regex also handles Unicode, contractions, and more punctuation.
fn ascii_pieces(text: &str) -> io::Result<Vec<&str>> {
    let bytes = text.as_bytes();
    if bytes.is_empty() || !bytes.iter().all(|b| b.is_ascii_alphabetic() || matches!(*b, b' ' | b',')) {
        return Err(io::Error::new(io::ErrorKind::InvalidInput,
            "Raw text currently supports only ASCII letters, spaces and commas"));
    }

    let mut pieces = Vec::new();
    let mut start = 0;
    while start < bytes.len() {
        let first = bytes[start];
        let next = bytes.get(start + 1).copied();
        let mut end = start + 1;
        if first.is_ascii_alphabetic() || next.is_some_and(|b| b.is_ascii_alphabetic()) {
            while end < bytes.len() && bytes[end].is_ascii_alphabetic() { end += 1; }
        } else if first == b',' || next == Some(b',') {
            while end < bytes.len() && bytes[end] == b',' { end += 1; }
        } else {
            while end < bytes.len() && bytes[end] == b' ' { end += 1; }
            if end < bytes.len() && end - start > 1 { end -= 1; }
        }
        pieces.push(&text[start..end]);
        start = end;
    }
    Ok(pieces)
}

fn parse_tokens(mode: &str, value: &str, tokenizer: &lwie::bpe::ByteBpe) -> io::Result<Vec<u32>> {
    let invalid = || io::Error::new(io::ErrorKind::InvalidInput, USAGE);
    match mode {
        "--word" if !value.is_empty() && value.bytes().all(|byte| byte.is_ascii_alphabetic()) => {
            // A plain ASCII word is a single Qwen3.5 pre-tokenization piece.
            // No chat template, whitespace or automatic BOS is inserted.
            tokenizer.encode_piece(value)
        }
        "--text" => {
            let mut ids = Vec::new();
            for piece in ascii_pieces(value)? {
                ids.extend(tokenizer.encode_piece(piece)?);
            }
            Ok(ids)
        }
        "--ids" => value.split(',').map(|piece| {
            let id: u32 = piece.parse().map_err(|_| invalid())?;
            if u64::from(id) >= lwie::qwen35::VOCABULARY { return Err(invalid()); }
            Ok(id)
        }).collect(),
        _ => Err(invalid()),
    }
}

#[cfg(all(target_os = "macos", target_arch = "aarch64"))]
fn run() -> io::Result<()> {
    use std::{env, fs::File, io::BufReader};
    let mut args = env::args_os().skip(1);
    let invalid = || io::Error::new(io::ErrorKind::InvalidInput, USAGE);
    let path = args.next().ok_or_else(invalid)?;
    if path == "--help" || path == "-h" {
        println!("{USAGE}");
        return Ok(());
    }
    let mode = args.next().and_then(|v| v.into_string().ok()).ok_or_else(invalid)?;
    let value = args.next().and_then(|v| v.into_string().ok()).ok_or_else(invalid)?;
    let max_tokens: usize = match args.next() {
        None => 1,
        Some(flag) if flag == "--max-tokens" => args.next().and_then(|v| v.into_string().ok())
            .and_then(|v| v.parse().ok()).filter(|n| (1..=256).contains(n)).ok_or_else(invalid)?,
        Some(_) => return Err(invalid()),
    };
    if args.next().is_some() { return Err(invalid()); }

    let file = File::open(path)?;
    let len = file.metadata()?.len();
    let mut reader = BufReader::new(file);
    let tokenizer = lwie::bpe::ByteBpe::from_gguf(lwie::gguf::read_tokenizer(&mut reader, len)?)?;
    let ids = parse_tokens(&mode, &value, &tokenizer)?;
    println!("backend=LWIE/Metal gguf_bytes={len}");
    println!("input_ids={ids:?}");
    if mode != "--ids" { println!("input_text={value:?}"); }
    let capacity = ids.len().checked_add(max_tokens - 1).ok_or_else(invalid)?;
    let mut model = lwie::native_model::NativeModel::load(reader, len, capacity)?;
    let mut generated = Vec::with_capacity(max_tokens);
    let mut bytes = Vec::new();
    let mut id = model.greedy(&ids)?;
    for step in 0..max_tokens {
        generated.push(id);
        if id == tokenizer.eos() { break; }
        match tokenizer.decode_bytes(id) {
            Ok(part) => bytes.extend(part),
            Err(error) => println!("output_bytes_unavailable_for_id_{id}={error}"),
        }
        if step + 1 < max_tokens { id = model.greedy(&[id])?; }
    }
    if max_tokens == 1 { println!("output_id={}", generated[0]); }
    println!("output_ids={generated:?}");
    let hex: Vec<_> = bytes.iter().map(|b| format!("{b:02x}")).collect();
    println!("output_hex={}", hex.join(""));
    println!("output_text={:?}", String::from_utf8_lossy(&bytes));
    Ok(())
}

#[cfg(not(all(target_os = "macos", target_arch = "aarch64")))]
fn run() -> io::Result<()> {
    Err(io::Error::new(io::ErrorKind::Unsupported, "LWIE needs Apple Silicon and Metal"))
}

fn main() -> ExitCode {
    match run() {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => { eprintln!("lwie: {error}"); ExitCode::FAILURE }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use lwie::{bpe::ByteBpe, gguf::TokenizerData};

    #[test]
    fn raw_prompt_keeps_the_final_space_and_qwen_word_boundaries() {
        assert_eq!(ascii_pieces("En un lugar de la mancha, de cuyo nombre no ").unwrap(),
            ["En", " un", " lugar", " de", " la", " mancha", ",", " de", " cuyo", " nombre", " no", " "]);
        assert_eq!(ascii_pieces("a   b ,,c  ").unwrap(), ["a", "  ", " b", " ,,", "c", "  "]);
        assert!(ascii_pieces("ñ").is_err());
    }

    #[test]
    fn word_and_explicit_ids_agree_for_a_single_segment() {
        let tokenizer = ByteBpe::from_gguf(TokenizerData {
            tokens: ["a", "b", "ab", "<eos>"].into_iter().map(str::to_owned).collect(),
            token_types: vec![1, 1, 1, 3],
            merges: vec!["a b".into()],
            eos: 3,
        }).unwrap();
        assert_eq!(parse_tokens("--word", "ab", &tokenizer).unwrap(), vec![2]);
        assert_eq!(parse_tokens("--ids", "2,3", &tokenizer).unwrap(), vec![2, 3]);
        assert!(parse_tokens("--word", "a b", &tokenizer).is_err());
        assert!(parse_tokens("--ids", "248320", &tokenizer).is_err());
        assert!(parse_tokens("--ids", "", &tokenizer).is_err());
    }
}

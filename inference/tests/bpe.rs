use lwie::{bpe::ByteBpe, gguf::TokenizerData};

fn tokenizer(merges: &[&str]) -> ByteBpe {
    let tokens = ["a","b","c","ab","bc","abc","Ġ","Ã","©","[EOS]"];
    let mut types = vec![1; tokens.len()];
    types[9] = 3;
    ByteBpe::from_gguf(TokenizerData {
        tokens: tokens.iter().map(|s| s.to_string()).collect(),
        token_types: types,
        merges: merges.iter().map(|s| s.to_string()).collect(),
        eos: 9,
    }).unwrap()
}

#[test]
fn the_lowest_merge_rank_wins_even_when_the_pair_is_later() {
    assert_eq!(tokenizer(&["b c", "a b"]).encode_piece("abc").unwrap(), [0,4]);
}

#[test]
fn new_pairs_are_considered_after_a_merge() {
    assert_eq!(tokenizer(&["a b", "ab c"]).encode_piece("abc").unwrap(), [5]);
}

#[test]
fn nonascii_bytes_round_trip_across_token_boundaries() {
    let bpe = tokenizer(&[]);
    let encoded = bpe.encode_piece(" é").unwrap();
    assert_eq!(encoded, [6,7,8]);
    let bytes: Vec<u8> = encoded.into_iter().flat_map(|id| bpe.decode_bytes(id).unwrap()).collect();
    assert_eq!(bytes, " é".as_bytes());
}

#[test]
fn bad_control_out_of_range_and_missing_symbols_are_rejected() {
    let bpe = tokenizer(&[]);
    assert_eq!(bpe.eos(), 9);
    assert!(bpe.decode_bytes(bpe.eos()).is_err());
    assert!(bpe.decode_bytes(900).is_err());
    assert!(bpe.encode_piece("x").is_err());
    assert!(bpe.encode_piece(&"a".repeat(4097)).is_err());
    assert!(bpe.encode_piece("").unwrap().is_empty());
}

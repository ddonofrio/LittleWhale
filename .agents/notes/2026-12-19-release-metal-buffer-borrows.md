# Release the Metal buffer accessor’s temporary reference on return

The [Objective-C bridge](../../inference/src/native_encoder.m) gave the Metal contents getter a precisely scoped strong receiver. The bridge released this temporary on return, and the [Rust borrow](../../inference/src/native_model.rs) kept its owning Metal handle live for use of the returned bytes. The change prevented repeated buffer replacements from accumulating deferred references in callers without an autorelease pool. [Clang ARC’s interior-pointer rules](https://clang.llvm.org/docs/AutomaticReferenceCounting.html#interior-pointers)

The named Metal regression retained four dropped 16 MiB buffers with the original bridge and returned to the starting allocation count after every drop with the change. A separate probe covered valid and rejected ranges, readback after a completed command, and an accessor timing comparison with an explicit local pool.

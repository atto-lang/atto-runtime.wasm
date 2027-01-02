# Experimental integer actor initialization

## Backend integration

The browser tenant loader now validates the new spawn and startup signatures together. The scheduler passes the typed operands to a private instance before publishing the actor. The ordinary no-input ABI remains available. An import lookup uses its own signature reader so local entry validation remains independent of the spawn import index.

Run from the checkout root.

```sh
node --test tests/actor-init/startup.test.mjs tests/browser-tenant-actor-types.test.mjs tests/browser-tenant-main-i64.test.mjs
```

## Initial experimental runner

The Node driver checks browser admission, private memories and turn counts. The linked counter gets a new instance on a guest division fault.

Use only trusted, locally generated modules from the RS actor init profile. Run the parity suite with `--targets rs` to exercise both hosts on the same artifact. Pass `--supervised` only for the linked counter with one signed decimal mail per line.

See the [startup contract](https://github.com/atto-lang/atto-spec/pull/1394) and the [parity suite](https://github.com/atto-lang/atto-platform-conformance/pull/2694). From `harness/compiler-parity` run `python3 actor-init/native.py --fetch --root /tmp/atto-rs-checkouts --targets rs` with a new checkout directory. For supervised typed modules the browser host charges eight bytes for a checkpoint, replays the original inputs into a new instance and restores the last committed scalar. Failed turns publish no pending mail, children or output. The older linked runner retains its separate recreation behavior.

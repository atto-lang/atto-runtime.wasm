# Experimental integer actor initialization

## Backend integration

The browser tenant loader now validates the new spawn and startup signatures together. The scheduler passes the typed operands to a private instance before publishing the actor. The ordinary no-input ABI remains available. Eight targeted Node tests passed locally.

Run from the checkout root.

```sh
node --test tests/actor-init/startup.test.mjs tests/browser-tenant-actor-types.test.mjs tests/browser-tenant-main-i64.test.mjs
```

## Initial experimental runner

The Node driver checks browser admission, private memories and turn counts. The linked counter gets a new instance on a guest division fault.

Use only trusted, locally generated modules from the RS actor init profile. Run the parity suite with `--targets rs` to exercise both hosts on the same artifact. Pass `--supervised` only for the linked counter with one signed decimal mail per line.

See [the proposed contract](https://github.com/atto-lang/atto-spec/pull/1181) and [shared cases](https://github.com/atto-lang/atto-spec/pull/1182). The matching branch in atto-lang/atto-compilers-parity-testing is `feature/actor-init-int-v1`. Run `python3 actor-init/verify.py --targets rs` from that checkout with sibling repositories. The runner checks shared files for drift.

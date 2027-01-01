//! Structural positional tuple v2 contract integrity; never guest parity.

use crate::{denied, git_blob_sha1, read_bounded, read_inventory};
use serde_json::{json, Value};
use std::collections::BTreeSet;
use std::path::Path;

const README: &str = "contracts/structural/v2/README.md";
const MANIFEST: &str = "contracts/structural/v2/cases.json";
const README_BLOB_SHA1: &str = "1a61b6267fd2185879628d7879db05804698a310";
const MANIFEST_BLOB_SHA1: &str = "57c80adaa4029c6fd3e46a63c490cb193f951568";
const MAX_BYTES: u64 = 64 * 1024;
const CASES: [(&str, &str); 30] = [
    ("syn.explicit", "accept"),
    ("syn.shorthand", "accept"),
    ("syn.structural", "accept"),
    ("syn.optional.middle", "reject"),
    ("syn.optional.value", "accept"),
    ("shape.two", "accept"),
    ("shape.three", "accept"),
    ("shape.four", "accept"),
    ("shape.direct", "accept"),
    ("shape.one", "reject"),
    ("shape.wrong.required", "reject"),
    ("shape.wrong.optional", "reject"),
    ("shape.exact.extra", "reject"),
    ("shape.non.tuple", "reject"),
    ("shape.unknown.spread", "reject"),
    ("shape.private.extra", "reject"),
    ("overload.arity.first", "accept"),
    ("overload.same.arity", "reject"),
    ("overload.primitive", "reject"),
    ("overload.ambiguous.pack", "reject"),
    ("safety.mutable", "reject"),
    ("safety.async", "reject"),
    ("safety.actor", "reject"),
    ("safety.fixed.array", "reject"),
    ("safety.eval.once", "accept"),
    ("safety.no.implicit.pack", "reject"),
    ("safety.tuple.width.65", "reject"),
    ("safety.family.size.129", "reject"),
    ("safety.unknown.slot", "reject"),
    ("safety.mutable.borrow.slot", "reject"),
];

fn has_exactly(value: &Value, keys: &[&str]) -> bool {
    value.as_object().is_some_and(|object| {
        object.keys().map(String::as_str).collect::<BTreeSet<_>>()
            == keys.iter().copied().collect::<BTreeSet<_>>()
    })
}

/// The meaning of the manifest, apart from the pinned bytes.
fn verify_document(document: &Value) -> Result<usize, String> {
    if !has_exactly(document, &["contract", "status", "backend_ids", "cases"]) {
        return Err(denied("unexpected v2 manifest schema"));
    }
    if document["contract"] != "oreslang.structural-positional-tuple.v2" {
        return Err(denied("v2 contract name changed"));
    }
    if document["status"] != "target-only" {
        return Err(denied("v2 runtime parity promoted without proof"));
    }
    if document["backend_ids"] != json!(["java", "llvm", "net", "wasm", "forge"]) {
        return Err(denied("v2 backend order/scope drift"));
    }
    let cases = document["cases"]
        .as_array()
        .filter(|cases| cases.len() == CASES.len())
        .ok_or_else(|| denied("missing or extra v2 case"))?;
    for (case, (id, expect)) in cases.iter().zip(CASES) {
        if !has_exactly(case, &["id", "expect", "source", "reason"]) {
            return Err(format!("invalid v2 case fields: {id}"));
        }
        if case["id"] != id || case["expect"] != expect {
            return Err(format!("changed v2 case identity/order/outcome: {id}"));
        }
        for field in ["source", "reason"] {
            if case[field]
                .as_str()
                .is_none_or(|text| text.trim().is_empty())
            {
                return Err(format!("missing v2 {field}: {id}"));
            }
        }
    }
    Ok(cases.len())
}

fn verify(document: &Value, readme: &[u8], manifest: &[u8]) -> Result<usize, String> {
    if git_blob_sha1(readme) != README_BLOB_SHA1 {
        return Err(denied("v2 README Git blob drift"));
    }
    if git_blob_sha1(manifest) != MANIFEST_BLOB_SHA1 {
        return Err(denied("v2 cases Git blob drift"));
    }
    verify_document(document)
}

fn load(root: &Path) -> Result<(Value, Vec<u8>, Vec<u8>), String> {
    let readme = read_bounded(&root.join(README), MAX_BYTES)?;
    let manifest = read_bounded(&root.join(MANIFEST), MAX_BYTES)?;
    Ok((read_inventory(&manifest)?, readme, manifest))
}

pub fn check(root: &Path) -> Result<usize, String> {
    let (document, readme, manifest) = load(root)?;
    verify(&document, &readme, &manifest)
}

pub fn self_test(root: &Path) -> Result<usize, String> {
    let (clean, readme, manifest) = load(root)?;
    verify(&clean, &readme, &manifest)?;
    let changes: [fn(&mut Value); 8] = [
        |d| drop(d["cases"].as_array_mut().expect("verified cases").pop()),
        |d| {
            let first = d["cases"][0].clone();
            d["cases"]
                .as_array_mut()
                .expect("verified cases")
                .push(first);
        },
        |d| d["cases"].as_array_mut().expect("verified cases").reverse(),
        |d| d["cases"][0]["expect"] = json!("reject"),
        |d| d["cases"][0]["source"] = json!(""),
        |d| d["status"] = json!("verified"),
        |d| {
            drop(
                d["backend_ids"]
                    .as_array_mut()
                    .expect("verified backends")
                    .pop(),
            )
        },
        |d| d["unknown"] = json!("unreviewed"),
    ];
    for (index, change) in changes.iter().enumerate() {
        let mut document = clean.clone();
        change(&mut document);
        if verify_document(&document).is_ok() {
            return Err(format!("tampering escaped v2 gate: {index}"));
        }
    }
    let longer = |bytes: &[u8]| [bytes, b"\n"].concat();
    if verify(&clean, &longer(&readme), &manifest).is_ok()
        || verify(&clean, &readme, &longer(&manifest)).is_ok()
    {
        return Err(denied("changed v2 file bytes escaped the pin"));
    }
    Ok(changes.len() + 2)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn root() -> std::path::PathBuf {
        Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../..")
            .canonicalize()
            .expect("repository root")
    }

    #[test]
    fn checkout_matches_the_pinned_v2_contract() {
        assert_eq!(check(&root()).unwrap(), 30);
    }

    #[test]
    fn changed_manifests_and_files_are_denied() {
        assert_eq!(self_test(&root()).unwrap(), 10);
    }
}

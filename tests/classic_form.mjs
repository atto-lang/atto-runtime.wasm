// The shared library files write `if … do … fi` and may keep their functions in
// one module. The small source models in these tests read `if … then … fi` and
// plain functions. This changes the spelling only; comments are removed.
export function classic_form(source) {
  const code = source.replace(/\/\/[^\n]*/g, '');
  const wrapped = /^\s*define module \w+ as\n([\s\S]*)\nend\s*$/.exec(code);
  const plain = wrapped ? wrapped[1].replace(/^ {2}/gm, '') + '\n' : code;
  return plain.replace(/\bif\b([^;{}]*?);?\s+do\b/g, 'if$1 then');
}

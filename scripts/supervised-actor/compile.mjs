// Closed scalar profile. The compiler consumes every token and emits an
// import-free Wasm module. Only the supervisor reads the launch metadata.
const limit = (1n << 63n) - 1n;
const reserved = new Set(('define serial actor receive main end return spawn val with under self await pub async routine supervisor int void workers stdio cpu gpu quantum true false if else mut const let task suspends raise throw panic ActorMail').split(' '));

function parse(source) {
  if (typeof source !== 'string' || source.length > 65536 || /[^\t\n\r -~]/.test(source)) throw Error('E_SOURCE');
  const tokens = [];
  const scan = /[ \t\n\r]+|\/\/[^\r\n]*|[a-zA-Z_][a-zA-Z0-9_]*|[0-9]+|[{}():;.=+<>]/y;
  while (scan.lastIndex < source.length) {
    const match = scan.exec(source);
    if (!match) throw Error('E_TOKEN');
    if (/^\s|^\/\//.test(match[0])) continue;
    if (tokens.push(match[0]) > 2048) throw Error('E_BUDGET');
  }
  let i = 0;
  function take(word) {
    if (tokens[i] !== word) return false;
    i++;
    return true;
  }
  function requireWords(words) {
    for (const word of words.split(' ')) if (!take(word)) throw Error('E_ACTOR_SYNTAX at token ' + i);
  }
  function name() {
    const word = tokens[i++];
    if (!word || !/^[a-zA-Z]/.test(word) || reserved.has(word)) throw Error('E_NAME');
    return word;
  }
  function number() {
    const digits = tokens[i++];
    if (!/^(0|[1-9][0-9]{0,18})$/.test(digits) || BigInt(digits) > limit) throw Error('E_LITERAL');
    return BigInt(digits);
  }
  requireWords('define');
  const serial = take('serial');
  requireWords('actor');
  const actor = name();
  requireWords('as receive ( ActorMail < int >');
  const mail = name();
  requireWords(') : void { self . send ( ' + mail + ' . value +');
  const delta = number();
  requireWords(') ; self . end ( ) ; return ; } end pub async routine main ( ) : void {');
  const children = [];
  while (take('val')) {
    if (children.length === 8) throw Error('E_CAPACITY');
    const child = name();
    if (children.includes(child)) throw Error('E_NAME');
    requireWords('= spawn ' + actor + ' ( )');
    if (take('under')) requireWords('workers');
    else if (take('with')) requireWords('{ supervisor = workers ; }');
    else throw Error('E_SUPERVISOR_REQUIRED');
    requireWords('; await ' + child + ' . get_ready ( ) ;');
    children.push(child);
  }
  if (!children.length) throw Error('E_SPAWN');
  const replies = [];
  let input, value;
  for (const child of children) {
    requireWords(child + ' . send (');
    if (!replies.length) input = value = number();
    else {
      if (!take(replies.at(-1))) throw Error('E_REPLY_BINDING');
      requireWords('. value');
    }
    value += delta;
    if (value > limit) throw Error('E_OVERFLOW');
    requireWords(') ; val');
    const reply = name();
    if (children.includes(reply) || replies.includes(reply)) throw Error('E_NAME');
    replies.push(reply);
    requireWords('= ( await ' + child + ' . outputs . next ( ) ) . value . unwrap ( ) ;');
  }
  requireWords('stdio . stdout . write ( ' + replies.at(-1) + ' . value ) ;');
  for (const child of children) requireWords('await ' + child + ' . get_done ( ) ;');
  requireWords('return ; }');
  if (i !== tokens.length) throw Error('E_TRAILING');
  return {serial, input, delta, count: children.length};
}

// Positive signed LEB128, including the extra sign byte at bit 6.
function constant(n) {
  const bytes = [0x42];
  while (n >= 64n) {
    bytes.push(Number(n & 127n) | 128);
    n >>= 7n;
  }
  return [...bytes, Number(n)];
}
function vector(bytes) {
  if (bytes.length >= 128) throw Error('E_SECTION_SIZE');
  return [bytes.length, ...bytes];
}
export function compile(source) {
  const {serial, input, delta, count} = parse(source);
  const names = ['receive', 'input', 'count', 'serial'];
  const exports = names.flatMap((s, i) => [...vector([...Buffer.from(s)]), 0, i]);
  const body = code => vector([0, ...code, 0x0b]);
  // Trap if payload > INT64_MAX - delta. The profile only adds nonnegative deltas.
  const receive = [0x20, 0, ...constant(limit - delta), 0x55, 0x04, 0x40, 0x00, 0x0b,
                   0x20, 0, ...constant(delta), 0x7c];
  return Uint8Array.from([
    0,97,115,109,1,0,0,0,
    1,...vector([2,0x60,1,0x7e,1,0x7e,0x60,0,1,0x7e]),
    3,...vector([4,0,1,1,1]),
    7,...vector([4,...exports]),
    10,...vector([4,...body(receive),...body(constant(input)),
      ...body(constant(BigInt(count))),...body(constant(BigInt(serial)))])
  ]);
}

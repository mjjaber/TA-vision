/** Lexer and parser for a Pine-style language. Scripts are interpreted, never passed to eval. */
export class ScriptError extends Error {
  constructor(msg: string, public line: number) { super(msg) }
}
type TokK = 'num' | 'str' | 'id' | 'op' | 'color' | 'nl' | 'in' | 'out' | 'eof'
export interface Tok { k: TokK; v: string; line: number }

const OPS = ['=>', ':=', '+=', '-=', '*=', '/=', '%=', '==', '!=', '<=', '>=', '+', '-', '*', '/', '%', '<', '>', '=', '?', ':', ',', '.', '(', ')', '[', ']']
const CONT_END = new Set(['+', '-', '*', '/', '%', '<', '>', '=', '?', ':', ',', '==', '!=', '<=', '>=', ':=', '+=', '-=', 'and', 'or', 'not'])
const CONT_START = new Set(['?', ':', '+', '*', '/', '%', '==', '!=', '<=', '>=', '<', '>', 'and', 'or', '.'])

export function lex(src: string): Tok[] {
  const out: Tok[] = []
  const stack = [0]
  let depth = 0
  const lines = src.replace(/\r\n?/g, '\n').split('\n')
  for (let ln = 0; ln < lines.length; ln++) {
    const s = lines[ln], line = ln + 1
    let i = 0, col = 0
    while (i < s.length && (s[i] === ' ' || s[i] === '\t')) { col += s[i] === '\t' ? 4 : 1; i++ }
    if (i >= s.length || s.startsWith('//', i)) continue
    const first: Tok[] = []
    while (i < s.length) {
      const ch = s[i]
      if (ch === ' ' || ch === '\t') { i++; continue }
      if (s.startsWith('//', i)) break
      let m: RegExpExecArray | null
      const rest = s.slice(i)
      if ((m = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(rest))) { first.push({ k: 'num', v: m[0], line }); i += m[0].length }
      else if ((m = /^#([0-9a-fA-F]{8}|[0-9a-fA-F]{6})/.exec(rest))) { first.push({ k: 'color', v: m[0], line }); i += m[0].length }
      else if ((m = /^[A-Za-z_]\w*/.exec(rest))) { first.push({ k: 'id', v: m[0], line }); i += m[0].length }
      else if (ch === '"' || ch === "'") {
        let j = i + 1, v = ''
        while (j < s.length && s[j] !== ch) { if (s[j] === '\\' && j + 1 < s.length) { j++; v += s[j] === 'n' ? '\n' : s[j] } else v += s[j]; j++ }
        if (j >= s.length) throw new ScriptError('This text is missing its closing quote', line)
        first.push({ k: 'str', v, line }); i = j + 1
      } else {
        const op = OPS.find(o => rest.startsWith(o))
        if (!op) throw new ScriptError(`Unexpected character "${ch}"`, line)
        first.push({ k: 'op', v: op, line }); i += op.length
      }
    }
    if (!first.length) continue
    const prev = out[out.length - 1]
    const cont = depth > 0 || (prev?.k === 'nl' && out.length > 1 && (() => {
      const p = out[out.length - 2]
      return ((p.k === 'op' || p.k === 'id') && CONT_END.has(p.v)) || (col > stack[stack.length - 1] && (first[0].k === 'op' || first[0].k === 'id') && CONT_START.has(first[0].v))
        // Pine wraps lines by indenting to something other than a multiple of four
        || (col > stack[stack.length - 1] && col % 4 !== 0 && p.v !== '=>' && !opensBlock(out))
    })())
    if (cont && prev?.k === 'nl') out.pop()
    if (!cont) {
      while (col < stack[stack.length - 1]) { stack.pop(); out.push({ k: 'out', v: '', line }) }
      if (col > stack[stack.length - 1]) { stack.push(col); out.push({ k: 'in', v: '', line }) }
    }
    for (const t of first) {
      if (t.k === 'op') { if (t.v === '(' || t.v === '[') depth++; else if (t.v === ')' || t.v === ']') depth = Math.max(0, depth - 1) }
      out.push(t)
    }
    if (depth === 0) out.push({ k: 'nl', v: '', line })
  }
  const line = lines.length
  while (stack.length > 1) { stack.pop(); out.push({ k: 'out', v: '', line }) }
  out.push({ k: 'eof', v: '', line })
  return out
}
function opensBlock(out: Tok[]): boolean {
  let j = out.length - 2
  while (j >= 0 && out[j].k !== 'nl' && out[j].k !== 'in' && out[j].k !== 'out') {
    if (out[j].k === 'id' && /^(if|else|for|while|switch)$/.test(out[j].v)) return true
    j--
  }
  return false
}

export type Node = { id: number; line: number } & (
  | { t: 'num'; v: number } | { t: 'str'; v: string } | { t: 'bool'; v: boolean } | { t: 'color'; v: string } | { t: 'na' }
  | { t: 'id'; name: string }
  | { t: 'member'; path: string[] }
  | { t: 'bin'; op: string; a: Node; b: Node } | { t: 'un'; op: string; a: Node }
  | { t: 'tern'; c: Node; a: Node; b: Node }
  | { t: 'idx'; a: Node; i: Node }
  | { t: 'call'; fn: string; self?: Node; args: { name?: string; v: Node }[] }
  | { t: 'tuple'; items: Node[] }
  | { t: 'if'; c: Node; a: Node[]; b: Node[] | null }
  | { t: 'switch'; on: Node | null; cases: { when: Node | null; body: Node[] }[] }
  | { t: 'for'; v: string; from: Node; to: Node; by: Node | null; body: Node[] }
  | { t: 'forin'; v: string; i?: string; of: Node; body: Node[] }
  | { t: 'while'; c: Node; body: Node[] }
  | { t: 'decl'; name: string; persist: boolean; v: Node }
  | { t: 'destruct'; names: string[]; v: Node }
  | { t: 'assign'; name: string; op: string; v: Node }
  | { t: 'func'; name: string; params: { name: string; def?: Node }[]; body: Node[] }
  | { t: 'break' } | { t: 'continue' }
)
type NodeBody = Node extends infer T ? (T extends { id: number; line: number } ? Omit<T, 'id' | 'line'> : never) : never

const TYPES = new Set(['int', 'float', 'bool', 'string', 'color', 'series', 'simple', 'const', 'input', 'line', 'label', 'box', 'table', 'array'])

export function parse(src: string): Node[] {
  const toks = lex(src)
  let p = 0, nid = 0
  const peek = (k = 0) => toks[Math.min(toks.length - 1, p + k)]
  const is = (v: string, k = 0) => { const t = peek(k); return (t.k === 'op' || t.k === 'id') && t.v === v }
  const fail = (msg: string, line = peek().line): never => { throw new ScriptError(msg, line) }
  const show = (t: Tok) => (t.k === 'nl' ? 'the end of the line' : t.k === 'eof' ? 'the end of the script' : t.k === 'in' ? 'an indented line' : t.k === 'out' ? 'the end of a block' : `"${t.v}"`)
  const eat = (v: string) => { if (!is(v)) fail(`Expected "${v}" but found ${show(peek())}`); return toks[p++] }
  const ident = () => { const t = peek(); if (t.k !== 'id') fail(`Expected a name but found ${show(t)}`); p++; return t.v }
  const mk = (b: NodeBody, line: number): Node => ({ ...b, id: nid++, line }) as Node

  const block = (): Node[] => {
    if (peek().k === 'nl') p++
    if (peek().k !== 'in') fail('Expected an indented block here')
    p++
    const out: Node[] = []
    while (peek().k !== 'out' && peek().k !== 'eof') out.push(...statement())
    if (peek().k === 'out') p++
    return out
  }
  const inlineOrBlock = (): Node[] => (peek().k === 'nl' ? block() : statement())

  function statement(): Node[] {
    const out: Node[] = [one()]
    while (is(',')) { p++; out.push(one()) }
    if (peek().k === 'nl') p++
    else if (peek().k !== 'out' && peek().k !== 'eof' && toks[p - 1].k !== 'out' && toks[p - 1].k !== 'nl') fail(`Unexpected ${show(peek())}`)
    return out
  }
  /** Skip "float", "series int", "array<float>" in front of a name. */
  function skipType() {
    for (;;) {
      const t = peek()
      if (t.k !== 'id' || !TYPES.has(t.v)) return
      let k = 1
      if (is('<', 1)) { while (!is('>', k) && peek(k).k !== 'nl') k++; k++ }
      if (is('[', k) && is(']', k + 1)) k += 2
      if (peek(k).k !== 'id') return
      p += k
    }
  }
  function structured(): Node | null {
    const t = peek()
    if (is('if')) {
      p++
      const c = expr(), a = block()
      let b: Node[] | null = null
      if (is('else')) { p++; b = is('if') ? [structured()!] : block() }
      return mk({ t: 'if', c, a, b }, t.line)
    }
    if (is('switch')) {
      p++
      const on = peek().k === 'nl' ? null : expr()
      if (peek().k === 'nl') p++
      if (peek().k !== 'in') fail('Expected indented cases after switch')
      p++
      const cases: { when: Node | null; body: Node[] }[] = []
      while (peek().k !== 'out' && peek().k !== 'eof') {
        const when = is('=>') ? null : expr()
        eat('=>')
        cases.push({ when, body: inlineOrBlock() })
      }
      if (peek().k === 'out') p++
      return mk({ t: 'switch', on, cases }, t.line)
    }
    if (is('for')) {
      p++
      if (is('[')) { p++; const i = ident(); eat(','); const v = ident(); eat(']'); eat('in'); const of = expr(); return mk({ t: 'forin', v, i, of, body: block() }, t.line) }
      const v = ident()
      if (is('in')) { p++; const of = expr(); return mk({ t: 'forin', v, of, body: block() }, t.line) }
      eat('=')
      const from = expr()
      eat('to')
      const to = expr()
      const by = is('by') ? (p++, expr()) : null
      return mk({ t: 'for', v, from, to, by, body: block() }, t.line)
    }
    if (is('while')) { p++; const c = expr(); return mk({ t: 'while', c, body: block() }, t.line) }
    return null
  }
  const rhs = (): Node => structured() ?? expr()

  function one(): Node {
    const t = peek()
    const s = structured()
    if (s) return s
    if (t.k === 'id') {
      if (['import', 'export', 'type', 'method', 'enum', 'library'].includes(t.v) && (peek(1).k === 'id' || is('(', 1))) fail(`"${t.v}" is not supported here. Libraries and custom types do not work in this editor.`)
      if (t.v === 'break' || t.v === 'continue') { p++; return mk({ t: t.v }, t.line) }
      if (t.v === 'var' || t.v === 'varip') { p++; skipType(); const name = ident(); eat('='); return mk({ t: 'decl', name, persist: true, v: rhs() }, t.line) }
      const save = p
      skipType()
      if (peek().k === 'id' && is('=', 1)) { const name = ident(); p++; return mk({ t: 'decl', name, persist: false, v: rhs() }, t.line) }
      p = save
      if (peek(1).k === 'op' && [':=', '+=', '-=', '*=', '/=', '%='].includes(peek(1).v)) { const name = ident(), op = toks[p++].v; return mk({ t: 'assign', name, op, v: rhs() }, t.line) }
      // f(a, b = 1) =>
      if (is('(', 1)) {
        let d = 0, k = 1
        do { if (is('(', k)) d++; else if (is(')', k)) d--; k++ } while (d > 0 && peek(k).k !== 'eof' && peek(k).k !== 'nl')
        if (is('=>', k)) {
          const name = ident()
          p++
          const params: { name: string; def?: Node }[] = []
          while (!is(')')) { skipType(); const nm = ident(); params.push({ name: nm, def: is('=') ? (p++, expr()) : undefined }); if (!is(')')) eat(',') }
          p++
          eat('=>')
          return mk({ t: 'func', name, params, body: inlineOrBlockFn() }, t.line)
        }
      }
    }
    if (is('[')) {
      let k = 1
      while (peek(k).k === 'id' || is(',', k)) k++
      if (is(']', k) && is('=', k + 1)) {
        p++
        const names: string[] = []
        while (!is(']')) { names.push(ident()); if (is(',')) p++ }
        p += 2
        return mk({ t: 'destruct', names, v: rhs() }, t.line)
      }
    }
    return expr()
  }
  /** One-line function bodies leave the newline for statement() to consume. */
  function inlineOrBlockFn(): Node[] {
    if (peek().k === 'nl') return block()
    const out = [one()]
    while (is(',') ) { p++; out.push(one()) }
    return out
  }

  function expr(): Node {
    const c = or()
    if (is('?')) { const l = toks[p++].line; const a = is('if') || is('switch') ? rhs() : expr(); eat(':'); return mk({ t: 'tern', c, a, b: expr() }, l) }
    return c
  }
  const bin = (next: () => Node, ...ops: string[]) => () => {
    let a = next()
    while (ops.some(o => is(o))) { const t = toks[p++]; a = mk({ t: 'bin', op: t.v, a, b: next() }, t.line) }
    return a
  }
  const mulE = bin(() => unary(), '*', '/', '%')
  const addE = bin(mulE, '+', '-')
  const rel = bin(addE, '<', '>', '<=', '>=')
  const eq = bin(rel, '==', '!=')
  const and = bin(eq, 'and')
  const or = bin(and, 'or')
  function unary(): Node {
    const t = peek()
    if (is('-') || is('+') || is('not')) { p++; return mk({ t: 'un', op: t.v, a: unary() }, t.line) }
    return postfix()
  }
  function args() {
    eat('(')
    const a: { name?: string; v: Node }[] = []
    while (!is(')')) {
      if (peek().k === 'eof') fail('This call is missing its closing ")"')
      if (peek().k === 'id' && is('=', 1)) { const name = ident(); p++; a.push({ name, v: expr() }) } else a.push({ v: expr() })
      if (!is(')')) eat(',')
    }
    p++
    return a
  }
  function postfix(): Node {
    let n = primary()
    for (;;) {
      if (is('[')) { const l = toks[p++].line; const i = expr(); eat(']'); n = mk({ t: 'idx', a: n, i }, l) }
      else if (is('.') ) {
        const l = toks[p++].line, name = ident()
        if (is('(')) n = mk({ t: 'call', fn: name, self: n, args: args() }, l)
        else fail(`Cannot read ".${name}" here`, l)
      } else return n
    }
  }
  function primary(): Node {
    const t = peek()
    p++
    switch (t.k) {
      case 'num': return mk({ t: 'num', v: parseFloat(t.v) }, t.line)
      case 'str': return mk({ t: 'str', v: t.v }, t.line)
      case 'color': return mk({ t: 'color', v: t.v }, t.line)
      case 'op':
        if (t.v === '(') { const e = expr(); eat(')'); return e }
        if (t.v === '[') { const items: Node[] = []; while (!is(']')) { items.push(expr()); if (!is(']')) eat(',') } p++; return mk({ t: 'tuple', items }, t.line) }
        break
      case 'id': {
        if (t.v === 'true' || t.v === 'false') return mk({ t: 'bool', v: t.v === 'true' }, t.line)
        const path = [t.v]
        while (is('.') && peek(1).k === 'id' && !LOCAL.has(path[0]) && NAMESPACES.has(path[0])) { p++; path.push(ident()) }
        // array.new<float>(...)
        if (path[0] === 'array' && is('<')) { while (!is('>')) p++; p++ }
        if (is('(')) return mk({ t: 'call', fn: path.join('.'), args: args() }, t.line)
        if (path.length > 1) return mk({ t: 'member', path }, t.line)
        if (t.v === 'na') return mk({ t: 'na' }, t.line)
        return mk({ t: 'id', name: t.v }, t.line)
      }
    }
    return fail(`Unexpected ${show(t)}`, t.line)
  }

  const LOCAL = new Set<string>()
  const prog: Node[] = []
  while (peek().k !== 'eof') {
    if (peek().k === 'in') fail('This line is indented but does not belong to a block')
    if (peek().k === 'nl') { p++; continue }
    prog.push(...statement())
  }
  return prog
}

export const NAMESPACES = new Set(['ta', 'math', 'str', 'color', 'input', 'strategy', 'request', 'array', 'line', 'label', 'box', 'table', 'syminfo', 'timeframe', 'barstate', 'plot', 'hline', 'shape', 'location', 'size', 'extend', 'xloc', 'yloc', 'format', 'display', 'barmerge', 'currency', 'alert', 'text', 'position', 'session', 'order', 'scale', 'ticker', 'matrix', 'map', 'linefill', 'polyline', 'chart', 'dayofweek', 'adjustment'])

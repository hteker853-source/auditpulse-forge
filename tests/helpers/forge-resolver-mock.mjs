// Stand-in for @forge/resolver: records definitions so tests can call them directly.
export default class Resolver {
  constructor() { this.defs = {}; }
  define(name, fn) { this.defs[name] = fn; }
  getDefinitions() { return this.defs; }
}

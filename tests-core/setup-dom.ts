/**
 * Minimal DOM + localStorage stub for the store unit tests.
 *
 * The Vitest environment is `node`, so the Svelte-rune stores that touch `document` /
 * `localStorage` need just enough of a browser to run. This is not a full DOM: it implements the
 * handful of members the stores and `modal-stack` read (dataset, classList, listeners, focus,
 * `querySelectorAll`), and lets a test override the two query methods per element.
 */
type Handler = (event: any) => void;

class ClassList {
  private _set = new Set<string>();
  add(...classes: string[]): void {
    classes.forEach((c) => this._set.add(c));
  }
  remove(...classes: string[]): void {
    classes.forEach((c) => this._set.delete(c));
  }
  contains(c: string): boolean {
    return this._set.has(c);
  }
  toggle(c: string, force?: boolean): boolean {
    const on = force === undefined ? !this._set.has(c) : force;
    if (on) this._set.add(c);
    else this._set.delete(c);
    return on;
  }
}

export class FakeElement {
  tagName: string;
  id = "";
  lang = "";
  hidden = false;
  disabled = false;
  tabIndex = 0;
  isConnected = true;
  className = "";
  textContent = "";
  dataset: Record<string, string> = {};
  classList = new ClassList();
  style: Record<string, string> = {};
  children: FakeElement[] = [];
  ownerDocument: FakeDocument | null = null;
  queryAllImpl: ((sel: string) => FakeElement[]) | null = null;
  queryOneImpl: ((sel: string) => FakeElement | null) | null = null;
  private _attrs: Record<string, string> = {};
  private _listeners: Record<string, Handler[]> = {};

  constructor(tag = "div") {
    this.tagName = tag.toUpperCase();
  }

  setAttribute(k: string, v: unknown): void {
    this._attrs[k] = String(v);
    if (k === "id") this.id = String(v);
  }
  getAttribute(k: string): string | null {
    return k in this._attrs ? this._attrs[k] : null;
  }
  removeAttribute(k: string): void {
    delete this._attrs[k];
  }
  hasAttribute(k: string): boolean {
    return k in this._attrs;
  }
  append(...nodes: FakeElement[]): void {
    for (const n of nodes) {
      n.ownerDocument = this.ownerDocument;
      this.children.push(n);
    }
  }
  appendChild(n: FakeElement): FakeElement {
    n.ownerDocument = this.ownerDocument;
    this.children.push(n);
    return n;
  }
  replaceChildren(...nodes: FakeElement[]): void {
    this.children = nodes;
  }
  addEventListener(type: string, fn: Handler): void {
    (this._listeners[type] ||= []).push(fn);
  }
  removeEventListener(type: string, fn: Handler): void {
    this._listeners[type] = (this._listeners[type] || []).filter((h) => h !== fn);
  }
  dispatch(type: string, event: any): void {
    for (const h of this._listeners[type] || []) h(event);
  }
  focus(): void {
    if (this.ownerDocument) this.ownerDocument.activeElement = this;
  }
  getClientRects(): object[] {
    return [{}];
  }
  closest(): FakeElement | null {
    return null;
  }
  contains(node: unknown): boolean {
    return node === this || this.children.includes(node as FakeElement);
  }
  querySelectorAll(sel: string): FakeElement[] {
    return this.queryAllImpl ? this.queryAllImpl(sel) : [];
  }
  querySelector(sel: string): FakeElement | null {
    return this.queryOneImpl ? this.queryOneImpl(sel) : null;
  }
}

export class FakeDocument {
  documentElement = new FakeElement("html");
  body = new FakeElement("body");
  activeElement: FakeElement | null = null;
  private _listeners: Record<string, Handler[]> = {};

  addEventListener(type: string, fn: Handler): void {
    (this._listeners[type] ||= []).push(fn);
  }
  removeEventListener(type: string, fn: Handler): void {
    this._listeners[type] = (this._listeners[type] || []).filter((h) => h !== fn);
  }
  createElement(tag: string): FakeElement {
    const el = new FakeElement(tag);
    el.ownerDocument = this;
    return el;
  }
  querySelectorAll(): FakeElement[] {
    return [];
  }
  querySelector(): FakeElement | null {
    return null;
  }
  /** Dispatch a keydown to every document-level listener (used to test Escape / Tab handling). */
  dispatchKeydown(key: string, init: { shiftKey?: boolean } = {}): { key: string; defaultPrevented: boolean } {
    const event = {
      key,
      shiftKey: false,
      defaultPrevented: false,
      preventDefault() {
        this.defaultPrevented = true;
      },
      ...init,
    };
    for (const h of this._listeners.keydown || []) h(event);
    return event;
  }
}

const storage = new Map<string, string>();

export const fakeLocalStorage = {
  getItem: (k: string): string | null => (storage.has(k) ? (storage.get(k) as string) : null),
  setItem: (k: string, v: unknown): void => {
    storage.set(k, String(v));
  },
  removeItem: (k: string): void => {
    storage.delete(k);
  },
  clear: (): void => {
    storage.clear();
  },
};

const doc = new FakeDocument();

(globalThis as any).document = doc;
(globalThis as any).window = globalThis;
(globalThis as any).localStorage = fakeLocalStorage;
(globalThis as any).HTMLElement = FakeElement;
(globalThis as any).getComputedStyle = () => ({ display: "block", visibility: "visible" });

export { doc };

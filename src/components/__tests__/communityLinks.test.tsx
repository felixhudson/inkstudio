import { act } from 'react';
import { createRoot, Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AboutModal } from '../AboutModal';
import { DiscordIcon } from '../DiscordIcon';
import { COMMUNITY_LINKS } from '../SocialIcons';
import { WelcomeScreen } from '../WelcomeScreen';
import { uiStoreActions } from '../../stores';
import { DEFAULT_APPEARANCE_CONFIG } from '../../types/appearance';
import {
  DISCORD_INVITE_URL,
  GITHUB_ISSUES_URL,
  GITHUB_REPO_URL,
  TWITTER_X_URL,
  WEBSITE_URL,
} from '../../utils/externalLinks';

const mockOpenExternalUrl = vi.fn<(...args: unknown[]) => Promise<void>>().mockResolvedValue(undefined);

vi.mock('../../utils/externalLinks', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../utils/externalLinks')>();
  return {
    ...actual,
    openExternalUrl: (...args: unknown[]) => mockOpenExternalUrl(...args),
  };
});

vi.mock('../../utils/recentDocumentsManager', () => ({
  loadRecentDocuments: vi.fn().mockResolvedValue([]),
  toggleStarDocument: vi.fn(),
  removeRecentDocument: vi.fn(),
  permanentlyDeleteDocument: vi.fn(),
  formatFileSize: (bytes: number) => `${Math.round(bytes / 1024)} KB`,
}));

class MiniText {
  nodeType = 3;
  nodeName = '#text';
  parentNode: MiniEl | null = null;
  constructor(
    public nodeValue: string,
    public ownerDocument: MiniDoc
  ) {}
}

class MiniComment {
  nodeType = 8;
  nodeName = '#comment';
  parentNode: MiniEl | null = null;
  constructor(
    public nodeValue: string,
    public ownerDocument: MiniDoc
  ) {}
}

class MiniStyle {
  private map = new Map<string, string>();
  [key: string]: unknown;
  setProperty(k: string, v: string) {
    this.map.set(k, String(v));
    this[k] = String(v);
  }
  getPropertyValue(k: string): string {
    return this.map.get(k) ?? (typeof this[k] === 'string' ? (this[k] as string) : '');
  }
  removeProperty(k: string) {
    this.map.delete(k);
    delete this[k];
  }
}

class MiniEl extends EventTarget {
  nodeType = 1;
  nodeName: string;
  tagName: string;
  namespaceURI = 'http://www.w3.org/1999/xhtml';
  parentNode: MiniEl | null = null;
  childNodes: Array<MiniEl | MiniText | MiniComment> = [];
  style = new MiniStyle();
  className = '';
  disabled = false;
  type = '';
  checked = false;
  attrs = new Map<string, string>();

  constructor(
    tag: string,
    public ownerDocument: MiniDoc
  ) {
    super();
    this.nodeName = tag.toUpperCase();
    this.tagName = tag.toUpperCase();
  }

  get firstChild() {
    return this.childNodes[0] ?? null;
  }

  get children(): MiniEl[] {
    return this.childNodes.filter((n): n is MiniEl => n instanceof MiniEl);
  }

  get textContent(): string {
    return this.childNodes
      .map((n) => (n instanceof MiniText ? n.nodeValue : n instanceof MiniEl ? n.textContent : ''))
      .join('');
  }

  set textContent(v: string) {
    this.childNodes = v ? [new MiniText(v, this.ownerDocument)] : [];
  }

  appendChild<T extends MiniEl | MiniText | MiniComment>(child: T): T {
    if (child.parentNode) child.parentNode.removeChild(child);
    child.parentNode = this;
    this.childNodes.push(child);
    return child;
  }

  insertBefore<T extends MiniEl | MiniText | MiniComment>(
    child: T,
    ref: MiniEl | MiniText | MiniComment | null
  ): T {
    if (!ref) return this.appendChild(child);
    if (child.parentNode) child.parentNode.removeChild(child);
    const idx = this.childNodes.indexOf(ref);
    child.parentNode = this;
    if (idx < 0) this.childNodes.push(child);
    else this.childNodes.splice(idx, 0, child);
    return child;
  }

  removeChild<T extends MiniEl | MiniText | MiniComment>(child: T): T {
    const idx = this.childNodes.indexOf(child);
    if (idx >= 0) this.childNodes.splice(idx, 1);
    child.parentNode = null;
    return child;
  }

  setAttribute(name: string, value: string) {
    const val = String(value);
    this.attrs.set(name, val);
    if (name === 'class') this.className = val;
  }

  getAttribute(name: string): string | null {
    if (name === 'class') return this.className || this.attrs.get('class') || null;
    return this.attrs.get(name) ?? null;
  }

  removeAttribute(name: string) {
    this.attrs.delete(name);
    if (name === 'class') this.className = '';
  }

  override dispatchEvent(event: Event): boolean {
    if (!event.target) {
      Object.defineProperty(event, 'target', { value: this, configurable: true });
    }
    let cur: MiniEl | null = this;
    while (cur) {
      Object.defineProperty(event, 'currentTarget', { value: cur, configurable: true });
      EventTarget.prototype.dispatchEvent.call(cur, event);
      if (!event.bubbles || event.cancelBubble) break;
      cur = cur.parentNode;
    }
    return !event.defaultPrevented;
  }

  click() {
    const ev = new Event('click', { bubbles: true, cancelable: true });
    this.dispatchEvent(ev);
  }
}

class MiniDoc extends EventTarget {
  nodeType = 9;
  defaultView: unknown = globalThis;
  documentElement: MiniEl;
  head: MiniEl;
  body: MiniEl;
  activeElement: MiniEl | null = null;

  constructor() {
    super();
    this.documentElement = new MiniEl('html', this);
    this.head = new MiniEl('head', this);
    this.body = new MiniEl('body', this);
    this.documentElement.appendChild(this.head);
    this.documentElement.appendChild(this.body);
    this.activeElement = this.body;
  }

  createElement(tag: string) {
    return new MiniEl(tag, this);
  }

  createElementNS(_ns: string, tag: string) {
    return new MiniEl(tag, this);
  }

  createTextNode(text: string) {
    return new MiniText(text, this);
  }

  createComment(text: string) {
    return new MiniComment(text, this);
  }
}

function walk(node: MiniEl, predicate: (el: MiniEl) => boolean, out: MiniEl[] = []): MiniEl[] {
  if (predicate(node)) out.push(node);
  for (const child of node.childNodes) {
    if (child instanceof MiniEl) walk(child, predicate, out);
  }
  return out;
}

function byTestId(root: MiniEl, id: string): MiniEl | null {
  return walk(root, (el) => el.getAttribute('data-testid') === id)[0] ?? null;
}

describe('Community & Social Links across surfaces and styles', () => {
  let doc: MiniDoc;
  let container: MiniEl;
  let root: Root | null = null;
  const origDoc = globalThis.document;
  const origWin = globalThis.window;
  const origHTMLElement = (globalThis as Record<string, unknown>).HTMLElement;
  const origHTMLIFrameElement = (globalThis as Record<string, unknown>).HTMLIFrameElement;
  const origNode = (globalThis as Record<string, unknown>).Node;
  const origElement = (globalThis as Record<string, unknown>).Element;
  const origAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  beforeEach(() => {
    doc = new MiniDoc();
    container = doc.createElement('div');
    doc.body.appendChild(container);
    const winTarget = new EventTarget();
    class HTMLIFrameElementShim extends MiniEl {}
    const mockWindow = {
      document: doc,
      addEventListener: winTarget.addEventListener.bind(winTarget),
      removeEventListener: winTarget.removeEventListener.bind(winTarget),
      dispatchEvent: winTarget.dispatchEvent.bind(winTarget),
      setTimeout: globalThis.setTimeout.bind(globalThis),
      clearTimeout: globalThis.clearTimeout.bind(globalThis),
      HTMLElement: MiniEl,
      HTMLIFrameElement: HTMLIFrameElementShim,
      Node: MiniEl,
      Element: MiniEl,
    };
    doc.defaultView = mockWindow;
    const g = globalThis as Record<string, unknown>;
    g.IS_REACT_ACT_ENVIRONMENT = true;
    g.document = doc;
    g.window = mockWindow;
    g.HTMLElement = MiniEl;
    g.HTMLIFrameElement = HTMLIFrameElementShim;
    g.Node = MiniEl;
    g.Element = MiniEl;
    mockOpenExternalUrl.mockClear();
    uiStoreActions.updateAppearance(DEFAULT_APPEARANCE_CONFIG, { persist: false });
  });

  afterEach(() => {
    if (root) {
      act(() => {
        root!.unmount();
      });
      root = null;
    }
    const g = globalThis as Record<string, unknown>;
    g.document = origDoc;
    g.window = origWin;
    g.HTMLElement = origHTMLElement;
    g.HTMLIFrameElement = origHTMLIFrameElement;
    g.Node = origNode;
    g.Element = origElement;
    g.IS_REACT_ACT_ENVIRONMENT = origAct;
  });

  it('exports valid community links and preserves DiscordIcon re-export', () => {
    expect(typeof DiscordIcon).toBe('function');
    expect(COMMUNITY_LINKS.map((l) => l.id)).toEqual(['discord', 'twitter', 'github', 'website']);
    expect(COMMUNITY_LINKS.find((l) => l.id === 'discord')?.url).toBe(DISCORD_INVITE_URL);
    expect(COMMUNITY_LINKS.find((l) => l.id === 'twitter')?.url).toBe(TWITTER_X_URL);
    expect(COMMUNITY_LINKS.find((l) => l.id === 'github')?.url).toBe(GITHUB_REPO_URL);
    expect(COMMUNITY_LINKS.find((l) => l.id === 'website')?.url).toBe(WEBSITE_URL);
  });

  it('WelcomeScreen renders Discord, X (Twitter), GitHub, Website & Issues and adapts across all chrome styles & densities', async () => {
    root = createRoot(container as unknown as HTMLElement);

    for (const chromeStyle of ['flat', 'hairline', 'islands'] as const) {
      const density = chromeStyle === 'islands' ? 'comfortable' : 'balanced';

      await act(async () => {
        uiStoreActions.updateAppearance({ chromeStyle, density }, { persist: false });
        root!.render(
          <WelcomeScreen
            userName="Sora"
            onNewDocument={vi.fn()}
            onOpenFile={vi.fn()}
            showToast={vi.fn()}
          />
        );
        await Promise.resolve();
      });

      const nav = byTestId(container, 'welcome-social-links');
      expect(nav).not.toBeNull();
      expect(nav?.getAttribute('data-chrome-style')).toBe(chromeStyle);

      if (chromeStyle === 'flat') {
        expect(nav?.className).toContain('border-l');
      } else if (chromeStyle === 'hairline') {
        expect(nav?.className).toContain('divide-x');
      } else {
        expect(nav?.className).toContain('gap-1');
      }

      const discordLink = byTestId(container, 'welcome-social-discord');
      const twitterLink = byTestId(container, 'welcome-social-twitter');
      const githubLink = byTestId(container, 'welcome-social-github');
      const websiteLink = byTestId(container, 'welcome-social-website');

      expect(discordLink?.getAttribute('href')).toBe(DISCORD_INVITE_URL);
      expect(twitterLink?.getAttribute('href')).toBe(TWITTER_X_URL);
      expect(githubLink?.getAttribute('href')).toBe(GITHUB_REPO_URL);
      expect(websiteLink?.getAttribute('href')).toBe(WEBSITE_URL);

      // Ensure no hardcoded Discord brand hex breaks mid-grey / sepia / light presets
      const allClassStrings = walk(container, () => true).map((el) => el.className);
      expect(allClassStrings.some((cls) => cls.includes('#5865F2'))).toBe(false);

      // Verify footer links & chrome adaptation
      const footer = byTestId(container, 'welcome-community-footer');
      expect(footer).not.toBeNull();
      expect(footer?.getAttribute('data-chrome-style')).toBe(chromeStyle);
      expect(byTestId(container, 'welcome-footer-twitter')?.getAttribute('href')).toBe(TWITTER_X_URL);
      expect(byTestId(container, 'welcome-footer-github')?.getAttribute('href')).toBe(GITHUB_REPO_URL);
      expect(byTestId(container, 'welcome-footer-issues')?.getAttribute('href')).toBe(GITHUB_ISSUES_URL);
    }

    // Clicking social links routes through openExternalUrl
    act(() => {
      byTestId(container, 'welcome-social-twitter')!.click();
      byTestId(container, 'welcome-social-github')!.click();
      byTestId(container, 'welcome-social-discord')!.click();
      byTestId(container, 'welcome-social-website')!.click();
    });

    expect(mockOpenExternalUrl).toHaveBeenNthCalledWith(1, TWITTER_X_URL);
    expect(mockOpenExternalUrl).toHaveBeenNthCalledWith(2, GITHUB_REPO_URL);
    expect(mockOpenExternalUrl).toHaveBeenNthCalledWith(3, DISCORD_INVITE_URL);
    expect(mockOpenExternalUrl).toHaveBeenNthCalledWith(4, WEBSITE_URL);
  });

  it('AboutModal renders all social links with chrome-style adaptation and semantic colors', () => {
    root = createRoot(container as unknown as HTMLElement);

    for (const chromeStyle of ['flat', 'hairline', 'islands'] as const) {
      act(() => {
        uiStoreActions.updateAppearance({ chromeStyle }, { persist: false });
        root!.render(<AboutModal isOpen onClose={vi.fn()} />);
      });

      const modal = byTestId(container, 'about-modal');
      expect(modal?.getAttribute('data-chrome-style')).toBe(chromeStyle);

      const twitterBtn = byTestId(container, 'about-link-twitter');
      const githubBtn = byTestId(container, 'about-link-github');
      const discordBtn = byTestId(container, 'about-link-discord');
      const websiteBtn = byTestId(container, 'about-link-website');
      const issuesBtn = byTestId(container, 'about-link-issues');

      expect(twitterBtn?.getAttribute('href')).toBe(TWITTER_X_URL);
      expect(githubBtn?.getAttribute('href')).toBe(GITHUB_REPO_URL);
      expect(discordBtn?.getAttribute('href')).toBe(DISCORD_INVITE_URL);
      expect(websiteBtn?.getAttribute('href')).toBe(WEBSITE_URL);
      expect(issuesBtn?.getAttribute('href')).toBe(GITHUB_ISSUES_URL);

      if (chromeStyle === 'islands') {
        expect(twitterBtn?.className).toContain('shadow-xs');
        expect(twitterBtn?.className).toContain('rounded-ui-md');
      } else {
        expect(twitterBtn?.className).toContain('rounded-ui-sm');
      }

      const allClassStrings = walk(container, () => true).map((el) => el.className);
      expect(allClassStrings.some((cls) => cls.includes('#5865F2'))).toBe(false);
    }

    act(() => {
      byTestId(container, 'about-link-twitter')!.click();
      byTestId(container, 'about-link-github')!.click();
    });
    expect(mockOpenExternalUrl).toHaveBeenCalledWith(TWITTER_X_URL);
    expect(mockOpenExternalUrl).toHaveBeenCalledWith(GITHUB_REPO_URL);
  });
});

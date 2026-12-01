import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LayerItem } from '../../types/editor';
import { SparseTileGrid, setPixel1Bit } from '../tileEngine';

const mockTauriInvoke = vi.fn();

vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => mockTauriInvoke(...args),
}));

import {
  buildCleanFileName,
  getParentDirectory,
  normalizeSavedFileName,
  parseInkProject,
  promptSaveAs,
  sanitizeDocumentStem,
  saveToExistingHandle,
  stripDocumentExtensions,
} from '../saveManager';
import { loadRecentDocuments, saveRecentDocument } from '../recentDocumentsManager';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

function makeTestSaveDoc(name: string) {
  const grid = new SparseTileGrid();
  const tile = grid.getOrCreateTile('layer-1', 0, 0, 'monochrome-1bit', 0);
  setPixel1Bit(tile.data!, 4, 4, 1);
  grid.setLayerFormat('layer-1', 'monochrome-1bit');

  const layers: LayerItem[] = [
    {
      id: 'layer-1',
      name: 'Ink Lineart',
      type: 'raster',
      visible: true,
      opacity: 1,
      blendMode: 'normal',
      locked: false,
      parentId: null,
    },
  ];

  return {
    name,
    dimensions: { width: 256, height: 256, dpi: 300 },
    colorMode: 'monochrome' as const,
    layers,
    tileGrid: grid,
    getEffectiveOpacity: () => 1,
    isLayerEffectivelyVisible: () => true,
  };
}

describe('File saving, resaving, and filename extension hygiene', () => {
  const g = globalThis as unknown as Record<string, unknown>;
  let prevWindow: unknown;
  let prevLocalStorage: unknown;

  beforeEach(() => {
    mockTauriInvoke.mockReset();
    prevWindow = g.window;
    prevLocalStorage = g.localStorage;
    const storage = createMemoryStorage();
    g.localStorage = storage;
    g.window = {
      localStorage: storage,
      __TAURI_INTERNALS__: {},
    };
  });

  afterEach(() => {
    if (prevWindow === undefined) delete g.window;
    else g.window = prevWindow;
    if (prevLocalStorage === undefined) delete g.localStorage;
    else g.localStorage = prevLocalStorage;
  });

  describe('filename & extension hygiene', () => {
    it('strips endlessly chained extensions while preserving version numbers and Unicode names', () => {
      expect(stripDocumentExtensions('Hero.ink.ink.ink.png.ink')).toBe('Hero');
      expect(stripDocumentExtensions('Hero.ink.ink.ink.png.ink*')).toBe('Hero');
      expect(stripDocumentExtensions('Chapter 1.2 (Final).ink')).toBe('Chapter 1.2 (Final)');
      expect(stripDocumentExtensions('イラスト.psd.png.ink')).toBe('イラスト');
      expect(stripDocumentExtensions('Untitled*')).toBe('Untitled');
      expect(stripDocumentExtensions('C:\\Projects\\Manga\\Page 04.ink.png')).toBe('Page 04');
    });

    it('builds clean single-extension filenames and normalizes saved names', () => {
      expect(sanitizeDocumentStem('My:Art?.ink.png.ink')).toBe('MyArt');
      expect(sanitizeDocumentStem('イラスト v2.1.ink')).toBe('イラスト v2.1');
      expect(buildCleanFileName('Hero.ink.ink.ink.png.ink', '.ink')).toBe('Hero.ink');
      expect(buildCleanFileName('Hero.ink', '.png')).toBe('Hero.png');
      expect(buildCleanFileName('Untitled*', '.ink')).toBe('Untitled.ink');

      expect(normalizeSavedFileName('Hero.ink.png', '.png')).toEqual({
        fileName: 'Hero.png',
        stem: 'Hero',
        extension: '.png',
      });
      expect(normalizeSavedFileName('Hero.png.ink', '.ink')).toEqual({
        fileName: 'Hero.ink',
        stem: 'Hero',
        extension: '.ink',
      });
      expect(normalizeSavedFileName('Chapter 1.2.ink', '.ink')).toEqual({
        fileName: 'Chapter 1.2.ink',
        stem: 'Chapter 1.2',
        extension: '.ink',
      });
    });

    it('extracts parent directories across Windows and POSIX paths', () => {
      expect(getParentDirectory('C:\\Projects\\Art\\Hero.ink')).toBe('C:\\Projects\\Art');
      expect(getParentDirectory('C:\\Hero.ink')).toBe('C:\\');
      expect(getParentDirectory('/Users/artist/Hero.ink')).toBe('/Users/artist');
      expect(getParentDirectory('Hero.ink')).toBeUndefined();
    });
  });

  describe('Tauri pick-first promptSaveAs & atomic direct resave', () => {
    it('canceling Save As performs zero serialization work', async () => {
      const onProgress = vi.fn();
      mockTauriInvoke.mockImplementation(async (cmd: string) => {
        if (cmd === 'scratch_disk_init') return undefined;
        if (cmd === 'native_pick_save_path') {
          return {
            canceled: true,
            fileName: null,
            path: null,
            directory: null,
            extension: null,
            filterIndex: 0,
          };
        }
        throw new Error(`Unexpected invoke: ${cmd}`);
      });

      const docData = { ...makeTestSaveDoc('Hero.ink.ink'), onProgress };
      await expect(promptSaveAs(docData, '.ink', false)).rejects.toThrow('Save canceled');

      const saveCalls = mockTauriInvoke.mock.calls.filter(([cmd]) => cmd !== 'scratch_disk_init');
      expect(saveCalls).toHaveLength(1);
      expect(saveCalls[0]).toEqual([
        'native_pick_save_path',
        expect.objectContaining({ suggestedName: 'Hero', defaultFilterIndex: 0 }),
      ]);
      expect(onProgress).not.toHaveBeenCalled();
    });

    it('heals chained extensions on Save As, embeds clean manifest.name, and resaves repeatedly without extension growth', async () => {
      let lastWrittenBytes: Uint8Array | null = null;
      let lastWrittenPath = '';

      mockTauriInvoke.mockImplementation(
        async (cmd: string, payload?: unknown, options?: { headers?: Record<string, string> }) => {
          if (cmd === 'scratch_disk_init') return undefined;
          if (cmd === 'native_pick_save_path') {
            const args = payload as { suggestedName: string };
            expect(args.suggestedName).toBe('Hero');
            return {
              canceled: false,
              fileName: 'Hero.ink',
              path: 'C:\\Art\\Hero.ink',
              directory: 'C:\\Art',
              extension: '.ink',
              filterIndex: 0,
            };
          }
          if (cmd === 'write_allowed_file_binary') {
            lastWrittenBytes = payload as Uint8Array;
            lastWrittenPath = decodeURIComponent(options?.headers?.['x-path'] || '');
            return lastWrittenBytes.byteLength;
          }
          throw new Error(`Unexpected invoke: ${cmd}`);
        }
      );

      // Start from a mangled document name as reported after many restarts
      const docData = makeTestSaveDoc('Hero.ink.ink.ink.png.ink');
      const saved = await promptSaveAs(docData, '.ink', false);

      expect(saved.name).toBe('Hero.ink');
      expect(saved.path).toBe('C:\\Art\\Hero.ink');
      expect(saved.extension).toBe('.ink');
      expect(lastWrittenPath).toBe('C:\\Art\\Hero.ink');
      expect(lastWrittenBytes).not.toBeNull();

      // Verify manifest.name inside the saved .ink archive is clean ("Hero", not "Hero.ink.ink...")
      const parsed1 = await parseInkProject(lastWrittenBytes!);
      expect(parsed1.name).toBe('Hero');

      // Perform 5 consecutive direct Ctrl+S resaves and verify filename & manifest stay 100% clean
      mockTauriInvoke.mockClear();
      for (let i = 0; i < 5; i++) {
        const res = await saveToExistingHandle({ ...docData, name: saved.name }, saved);
        expect(res.size).toBeGreaterThan(0);
      }

      // Never triggered Save As dialog during direct resaves
      const resaveCalls = mockTauriInvoke.mock.calls.filter(([cmd]) => cmd !== 'scratch_disk_init');
      expect(resaveCalls).toHaveLength(5);
      for (const call of resaveCalls) {
        expect(call[0]).toBe('write_allowed_file_binary');
      }
      expect(lastWrittenPath).toBe('C:\\Art\\Hero.ink');

      const parsedAfter5 = await parseInkProject(lastWrittenBytes!);
      expect(parsedAfter5.name).toBe('Hero');
    });

    it('verifies FileSystemFileHandle readwrite permission before saving in browser mode', async () => {
      g.window = { localStorage: g.localStorage };
      const write = vi.fn().mockResolvedValue(undefined);
      const close = vi.fn().mockResolvedValue(undefined);
      const queryPermission = vi.fn().mockResolvedValue('prompt');
      const requestPermission = vi.fn().mockResolvedValue('granted');
      const createWritable = vi.fn().mockResolvedValue({ write, close });

      const docData = makeTestSaveDoc('Sketch.ink.ink');
      const res = await saveToExistingHandle(docData, {
        name: 'Sketch.ink',
        extension: '.ink',
        handle: { queryPermission, requestPermission, createWritable },
      });

      expect(queryPermission).toHaveBeenCalledWith({ mode: 'readwrite' });
      expect(requestPermission).toHaveBeenCalledWith({ mode: 'readwrite' });
      expect(createWritable).toHaveBeenCalledTimes(1);
      expect(write).toHaveBeenCalledTimes(1);
      expect(close).toHaveBeenCalledTimes(1);
      expect(res.size).toBeGreaterThan(0);
    });
  });

  describe('Recent documents deduplication on resave across restarts', () => {
    it('deduplicates entries sharing the same disk path and preserves starred state', async () => {
      await saveRecentDocument({
        id: 'session-1',
        title: 'Hero.ink',
        path: 'C:\\Art\\Hero.ink',
        size: 102400,
        isStarred: true,
        isSaved: true,
        fileType: '.ink',
      });

      // Simulate restart -> new session id saving the same disk path (with different casing/slashes)
      await saveRecentDocument({
        id: 'session-2',
        title: 'Hero.ink',
        path: 'c:/art/hero.ink',
        size: 204800,
        isStarred: false,
        isSaved: true,
        fileType: '.ink',
      });

      const docs = await loadRecentDocuments();
      expect(docs).toHaveLength(1);
      expect(docs[0].id).toBe('session-2');
      expect(docs[0].size).toBe(204800);
      expect(docs[0].isStarred).toBe(true);
    });
  });
});

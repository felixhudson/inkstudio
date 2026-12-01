import { useCallback } from 'react';
import {
  CanvasDimensions,
  ComicFrame,
  SpeechBalloon,
  TextLayerData,
  VectorStroke,
  hasTileBackedLayer,
} from '../../types/editor';
import { ResizeCanvasOptions } from '../../types/settings';
import { createCanvasThumbnail, get2DContext } from '../../utils/canvasUtils';
import { releaseTemporaryCanvas } from '../../utils/tileEngine';
import { isBackgroundLayerId } from './layerTreeOps';
import { LayerManagerContext } from './types';

function transformPoint(
  x: number,
  y: number,
  scaleContent: boolean,
  offsetX: number,
  offsetY: number,
  scaleX: number,
  scaleY: number
): { x: number; y: number } {
  if (scaleContent) {
    return { x: x * scaleX, y: y * scaleY };
  }
  return { x: x + offsetX, y: y + offsetY };
}

function transformComicFramesForResize(
  frames: ComicFrame[],
  scaleContent: boolean,
  offsetX: number,
  offsetY: number,
  scaleX: number,
  scaleY: number
): ComicFrame[] {
  const avgScale = (scaleX + scaleY) * 0.5;
  return frames.map((frame) => ({
    ...frame,
    polygon: frame.polygon.map((pt) =>
      transformPoint(pt.x, pt.y, scaleContent, offsetX, offsetY, scaleX, scaleY)
    ),
    borderWidth: scaleContent ? Math.max(0.5, frame.borderWidth * avgScale) : frame.borderWidth,
  }));
}

function transformVectorStrokesForResize(
  strokes: VectorStroke[],
  scaleContent: boolean,
  offsetX: number,
  offsetY: number,
  scaleX: number,
  scaleY: number
): VectorStroke[] {
  const avgScale = (scaleX + scaleY) * 0.5;
  return strokes.map((stroke) => {
    const nextKnots = stroke.knots.map((k) => {
      const p = transformPoint(k.x, k.y, scaleContent, offsetX, offsetY, scaleX, scaleY);
      const handleIn = k.handleIn
        ? transformPoint(k.handleIn.x, k.handleIn.y, scaleContent, offsetX, offsetY, scaleX, scaleY)
        : k.handleIn;
      const handleOut = k.handleOut
        ? transformPoint(
            k.handleOut.x,
            k.handleOut.y,
            scaleContent,
            offsetX,
            offsetY,
            scaleX,
            scaleY
          )
        : k.handleOut;
      return {
        ...k,
        x: p.x,
        y: p.y,
        width: scaleContent ? Math.max(0.25, k.width * avgScale) : k.width,
        handleIn,
        handleOut,
      };
    });
    const minP = transformPoint(
      stroke.bounds.minX,
      stroke.bounds.minY,
      scaleContent,
      offsetX,
      offsetY,
      scaleX,
      scaleY
    );
    const maxP = transformPoint(
      stroke.bounds.maxX,
      stroke.bounds.maxY,
      scaleContent,
      offsetX,
      offsetY,
      scaleX,
      scaleY
    );
    return {
      ...stroke,
      knots: nextKnots,
      baseWidth: scaleContent ? Math.max(0.25, stroke.baseWidth * avgScale) : stroke.baseWidth,
      bounds: {
        minX: minP.x,
        minY: minP.y,
        maxX: maxP.x,
        maxY: maxP.y,
      },
    };
  });
}

function transformTextDataForResize(
  textData: TextLayerData,
  scaleContent: boolean,
  offsetX: number,
  offsetY: number,
  scaleX: number,
  scaleY: number
): TextLayerData {
  const p = transformPoint(textData.x, textData.y, scaleContent, offsetX, offsetY, scaleX, scaleY);
  if (!scaleContent) {
    return { ...textData, x: p.x, y: p.y };
  }
  const avgScale = (scaleX + scaleY) * 0.5;
  return {
    ...textData,
    x: p.x,
    y: p.y,
    fontSize: Math.max(4, Math.round(textData.fontSize * avgScale)),
    maxWidth:
      typeof textData.maxWidth === 'number'
        ? Math.max(10, Math.round(textData.maxWidth * scaleX))
        : textData.maxWidth,
  };
}

function transformBalloonForResize(
  balloon: SpeechBalloon,
  scaleContent: boolean,
  offsetX: number,
  offsetY: number,
  scaleX: number,
  scaleY: number
): SpeechBalloon {
  const avgScale = (scaleX + scaleY) * 0.5;
  const bPos = transformPoint(
    balloon.bounds.x,
    balloon.bounds.y,
    scaleContent,
    offsetX,
    offsetY,
    scaleX,
    scaleY
  );
  const mapTailPt = (pt: SpeechBalloon['tail']['start']) => {
    const mapped = transformPoint(pt.x, pt.y, scaleContent, offsetX, offsetY, scaleX, scaleY);
    return { ...pt, x: mapped.x, y: mapped.y };
  };
  return {
    ...balloon,
    bounds: {
      x: bPos.x,
      y: bPos.y,
      width: scaleContent ? Math.max(4, balloon.bounds.width * scaleX) : balloon.bounds.width,
      height: scaleContent ? Math.max(4, balloon.bounds.height * scaleY) : balloon.bounds.height,
    },
    tail: {
      start: mapTailPt(balloon.tail.start),
      control1: mapTailPt(balloon.tail.control1),
      control2: mapTailPt(balloon.tail.control2),
      tip: mapTailPt(balloon.tail.tip),
    },
    strokeWidth: scaleContent ? Math.max(0.5, balloon.strokeWidth * avgScale) : balloon.strokeWidth,
    fontSize: scaleContent ? Math.max(4, Math.round(balloon.fontSize * avgScale)) : balloon.fontSize,
  };
}

export function useLayerResize(ctx: LayerManagerContext) {
  const {
    dimensions,
    activeTileGridRef,
    layers,
    setLayers,
  } = ctx;

  // Resize canvas dimensions tile-by-tile directly inside SparseTileGrid (zero full-doc layer canvas)
  const resizeCanvas = useCallback(
    (
      newDims: CanvasDimensions,
      options: ResizeCanvasOptions = { width: newDims.width, height: newDims.height }
    ) => {
      const {
        scaleContent = false,
        anchor = 'center',
        backgroundColor = '#ffffff',
      } = options;

      const currentW = dimensions.width;
      const currentH = dimensions.height;
      const newW = newDims.width;
      const newH = newDims.height;
      const scaleX = newW / Math.max(1, currentW);
      const scaleY = newH / Math.max(1, currentH);

      let offsetX = 0;
      let offsetY = 0;

      if (!scaleContent) {
        if (typeof options.offsetX === 'number' && Number.isFinite(options.offsetX)) {
          offsetX = Math.round(options.offsetX);
        } else if (anchor === 'top-left' || anchor === 'left' || anchor === 'bottom-left') {
          offsetX = 0;
        } else if (anchor === 'top-right' || anchor === 'right' || anchor === 'bottom-right') {
          offsetX = newW - currentW;
        } else {
          offsetX = Math.round((newW - currentW) / 2);
        }

        if (typeof options.offsetY === 'number' && Number.isFinite(options.offsetY)) {
          offsetY = Math.round(options.offsetY);
        } else if (anchor === 'top-left' || anchor === 'top' || anchor === 'top-right') {
          offsetY = 0;
        } else if (anchor === 'bottom-left' || anchor === 'bottom' || anchor === 'bottom-right') {
          offsetY = newH - currentH;
        } else {
          offsetY = Math.round((newH - currentH) / 2);
        }
      }

      const updatedThumbnails = new Map<string, string>();
      const grid = activeTileGridRef.current;

      for (const layer of layers) {
        if (!hasTileBackedLayer(layer)) continue;
        const layerId = layer.id;
        const isBg = isBackgroundLayerId(layerId);
        const targetFormat =
          !isBg && layer.expressionColor === 'monochrome'
            ? 'monochrome-1bit'
            : !isBg && layer.expressionColor === 'gray'
              ? 'grayscale-8bit'
              : 'color-32bit';

        if (!grid.hasLayerTiles(layerId)) {
          if (isBg && backgroundColor !== 'transparent') {
            grid.fillLayerSolidColor(layerId, newW, newH, backgroundColor, 'color-32bit');
            updatedThumbnails.set(layerId, createCanvasThumbnail({ grid, layerId, dimensions: newDims }, false));
          } else {
            grid.setLayerFormat(layerId, targetFormat);
            grid.markLayerIngested(layerId);
          }
          continue;
        }

        grid.resizeLayerInGrid(layerId, dimensions, newDims, {
          scaleContent,
          offsetX,
          offsetY,
          isBackground: isBg,
          backgroundColor,
          targetFormat,
        });

        updatedThumbnails.set(layerId, createCanvasThumbnail({ grid, layerId, dimensions: newDims }, !isBg));
      }

      // Resize layer masks if present
      const updatedMasks = new Map<string, { maskCanvas: HTMLCanvasElement; maskThumb: string }>();
      layers.forEach((l) => {
        if (l.maskCanvas) {
          const tempMask = document.createElement('canvas');
          tempMask.width = l.maskCanvas.width;
          tempMask.height = l.maskCanvas.height;
          get2DContext(tempMask)?.drawImage(l.maskCanvas, 0, 0);

          l.maskCanvas.width = newW;
          l.maskCanvas.height = newH;
          const mCtx = get2DContext(l.maskCanvas);
          if (mCtx) {
            mCtx.fillStyle = '#ffffff';
            mCtx.fillRect(0, 0, newW, newH);
            if (scaleContent) {
              mCtx.drawImage(tempMask, 0, 0, tempMask.width, tempMask.height, 0, 0, newW, newH);
            } else {
              mCtx.drawImage(tempMask, offsetX, offsetY);
            }
          }
          releaseTemporaryCanvas(tempMask);
          updatedMasks.set(l.id, {
            maskCanvas: l.maskCanvas,
            maskThumb: createCanvasThumbnail(l.maskCanvas, false),
          });
        }
      });

      grid.notifyChange(true);

      const geometryChanged =
        scaleContent
          ? Math.abs(scaleX - 1) > 1e-6 || Math.abs(scaleY - 1) > 1e-6
          : offsetX !== 0 || offsetY !== 0;

      setLayers((prev) =>
        prev.map((l) => {
          const newThumb = updatedThumbnails.get(l.id);
          const maskInfo = updatedMasks.get(l.id);
          const hasCoordMeta =
            geometryChanged &&
            Boolean(
              l.comicFrames?.length ||
                l.vectorStrokes?.length ||
                l.textData ||
                l.balloonData ||
                l.balloons?.length
            );
          if (!newThumb && !maskInfo && !hasCoordMeta) return l;
          return {
            ...l,
            ...(newThumb ? { thumbnailUrl: newThumb } : {}),
            ...(maskInfo
              ? {
                  maskCanvas: maskInfo.maskCanvas,
                  maskThumbnailUrl: maskInfo.maskThumb,
                  maskVersion: (l.maskVersion || 0) + 1,
                }
              : {}),
            ...(geometryChanged && l.comicFrames?.length
              ? {
                  comicFrames: transformComicFramesForResize(
                    l.comicFrames,
                    scaleContent,
                    offsetX,
                    offsetY,
                    scaleX,
                    scaleY
                  ),
                }
              : {}),
            ...(geometryChanged && l.vectorStrokes?.length
              ? {
                  vectorStrokes: transformVectorStrokesForResize(
                    l.vectorStrokes,
                    scaleContent,
                    offsetX,
                    offsetY,
                    scaleX,
                    scaleY
                  ),
                }
              : {}),
            ...(geometryChanged && l.textData
              ? {
                  textData: transformTextDataForResize(
                    l.textData,
                    scaleContent,
                    offsetX,
                    offsetY,
                    scaleX,
                    scaleY
                  ),
                }
              : {}),
            ...(geometryChanged && l.balloonData
              ? {
                  balloonData: transformBalloonForResize(
                    l.balloonData,
                    scaleContent,
                    offsetX,
                    offsetY,
                    scaleX,
                    scaleY
                  ),
                }
              : {}),
            ...(geometryChanged && l.balloons?.length
              ? {
                  balloons: l.balloons.map((b) =>
                    transformBalloonForResize(b, scaleContent, offsetX, offsetY, scaleX, scaleY)
                  ),
                }
              : {}),
          };
        })
      );
    },
    [activeTileGridRef, dimensions, layers, setLayers]
  );

  return {
    resizeCanvas,
  };
}

import type { BrushPresetId, DecorationCategory } from '../types/editor';
import type { BuiltinBrushDefinition, BuiltinBrushSection } from './presetBrushes';

export const DECORATION_BRUSH_SECTIONS: BuiltinBrushSection[] = [
  { id: 'deco-background', label: 'Background' },
  { id: 'deco-clothing', label: 'Clothing' },
  { id: 'deco-effect', label: 'Effect' },
];

export const DECORATION_CATEGORY_SET = new Set<string>(
  DECORATION_BRUSH_SECTIONS.map((s) => s.id)
);

export const DEFAULT_DECORATION_PRESET_ID: BrushPresetId = 'deco-building';

export function isDecorationCategory(category: string | undefined): category is DecorationCategory {
  return Boolean(category && DECORATION_CATEGORY_SET.has(category));
}

export function resolveStaticBrushAssetUrl(assetPath: string): string {
  if (!assetPath) return '';
  if (assetPath.startsWith('data:') || assetPath.startsWith('http://') || assetPath.startsWith('https://') || assetPath.startsWith('blob:')) {
    return assetPath;
  }
  const base =
    typeof import.meta !== 'undefined' &&
    import.meta.env &&
    typeof import.meta.env.BASE_URL === 'string'
      ? import.meta.env.BASE_URL
      : '/';
  const cleanBase = base.endsWith('/') ? base : `${base}/`;
  const cleanPath = assetPath.replace(/^\/+/, '');
  return `${cleanBase}${cleanPath}`;
}

export const DECORATION_BRUSHES: BuiltinBrushDefinition[] = [
  {
    "id": "deco-building",
    "category": "deco-background",
    "name": "Building",
    "badge": "Background",
    "badgeBg": "bg-emerald-500/15",
    "badgeText": "text-emerald-300",
    "badgeBorder": "border-emerald-500/30",
    "desc": "Multi-tip manga cityscape buildings with primary outline and secondary fill",
    "icon": "sparkles",
    "staticTips": [
      {
        "assetPath": "brushes/decoration/background/building_0.png",
        "width": 156,
        "height": 300,
        "isDualToneTip": true
      },
      {
        "assetPath": "brushes/decoration/background/building_1.png",
        "width": 111,
        "height": 300,
        "isDualToneTip": true
      },
      {
        "assetPath": "brushes/decoration/background/building_2.png",
        "width": 100,
        "height": 300,
        "isDualToneTip": true
      },
      {
        "assetPath": "brushes/decoration/background/building_3.png",
        "width": 167,
        "height": 300,
        "isDualToneTip": true
      },
      {
        "assetPath": "brushes/decoration/background/building_4.png",
        "width": 122,
        "height": 300,
        "isDualToneTip": true
      },
      {
        "assetPath": "brushes/decoration/background/building_5.png",
        "width": 133,
        "height": 300,
        "isDualToneTip": true
      },
      {
        "assetPath": "brushes/decoration/background/building_6.png",
        "width": 144,
        "height": 300,
        "isDualToneTip": true
      },
      {
        "assetPath": "brushes/decoration/background/building_7.png",
        "width": 133,
        "height": 300,
        "isDualToneTip": true
      },
      {
        "assetPath": "brushes/decoration/background/building_8.png",
        "width": 144,
        "height": 300,
        "isDualToneTip": true
      },
      {
        "assetPath": "brushes/decoration/background/building_9.png",
        "width": 178,
        "height": 300,
        "isDualToneTip": true
      },
      {
        "assetPath": "brushes/decoration/background/building_10.png",
        "width": 189,
        "height": 300,
        "isDualToneTip": true
      },
      {
        "assetPath": "brushes/decoration/background/building_11.png",
        "width": 189,
        "height": 300,
        "isDualToneTip": true
      },
      {
        "assetPath": "brushes/decoration/background/building_12.png",
        "width": 167,
        "height": 300,
        "isDualToneTip": true
      }
    ],
    "settings": {
      "size": 500,
      "brushSizeUnit": 0,
      "minSizeFactor": 0,
      "opacity": 1,
      "flow": 1,
      "adjustDensityByGap": false,
      "blendTipsMode": "darken",
      "brushCombineMode": "normal",
      "spacing": 0.35,
      "hardness": 1,
      "thickness": 1,
      "thicknessVertical": true,
      "antiAlias": 1,
      "stabilization": 5,
      "postCorrection": 0,
      "sharpCorners": false,
      "smoothing": true,
      "usePressure": false,
      "useVelocity": false,
      "useTilt": false,
      "sizeSensor": {
        "usePressure": false,
        "pressureMin": 0,
        "useTilt": false,
        "tiltMin": 1,
        "invertTilt": false,
        "useVelocity": false,
        "velocityMin": 0,
        "invertVelocity": false,
        "useRandom": false,
        "randomMin": 0
      },
      "intervalSensor": {
        "usePressure": false,
        "pressureMin": 0,
        "useTilt": false,
        "tiltMin": 1,
        "invertTilt": false,
        "useVelocity": false,
        "velocityMin": 0,
        "invertVelocity": false,
        "useRandom": true,
        "randomMin": 0.8
      },
      "flipH": "random",
      "subTipOrder": "sequential",
      "isDualToneTip": true,
      "useGpu": true
    }
  },
  {
    "id": "deco-cloud",
    "category": "deco-background",
    "name": "Cloud",
    "badge": "Background",
    "badgeBg": "bg-emerald-500/15",
    "badgeText": "text-emerald-300",
    "badgeBorder": "border-emerald-500/30",
    "desc": "Soft scattered cloud clusters for sky backgrounds",
    "icon": "sparkles",
    "staticTips": [
      {
        "assetPath": "brushes/decoration/background/cloud_0.png",
        "width": 284,
        "height": 281
      }
    ],
    "settings": {
      "size": 300,
      "brushSizeUnit": 0,
      "minSizeFactor": 0,
      "opacity": 1,
      "flow": 1,
      "adjustDensityByGap": true,
      "blendTipsMode": "darken",
      "brushCombineMode": "normal",
      "spacing": 0.3,
      "hardness": 1,
      "thickness": 1,
      "thicknessVertical": true,
      "antiAlias": 1,
      "stabilization": 6,
      "postCorrection": 0,
      "sharpCorners": false,
      "smoothing": true,
      "usePressure": true,
      "useVelocity": false,
      "useTilt": false,
      "pressureCurve": [
        [
          0,
          0
        ],
        [
          0.3169,
          0.6948
        ],
        [
          1,
          1
        ]
      ],
      "sizeSensor": {
        "usePressure": true,
        "pressureMin": 0,
        "pressureCurve": [
          [
            0,
            0
          ],
          [
            0.3169,
            0.6948
          ],
          [
            1,
            1
          ]
        ],
        "useTilt": false,
        "tiltMin": 0,
        "invertTilt": false,
        "useVelocity": false,
        "velocityMin": 0,
        "invertVelocity": false,
        "useRandom": false,
        "randomMin": 0
      },
      "densitySensor": {
        "usePressure": true,
        "pressureMin": 0,
        "pressureCurve": [
          [
            0,
            0
          ],
          [
            0.7545,
            0.2818
          ],
          [
            1,
            1
          ]
        ],
        "useTilt": false,
        "tiltMin": 0,
        "invertTilt": false,
        "useVelocity": false,
        "velocityMin": 0,
        "invertVelocity": false,
        "useRandom": true,
        "randomMin": 0
      },
      "intervalSensor": {
        "usePressure": false,
        "pressureMin": 0,
        "useTilt": false,
        "tiltMin": 0,
        "invertTilt": false,
        "useVelocity": false,
        "velocityMin": 0,
        "invertVelocity": false,
        "useRandom": true,
        "randomMin": 0
      },
      "subTipOrder": "sequential",
      "spray": {
        "enabled": true,
        "size": 300,
        "density": 2,
        "bias": 1,
        "sizeSensor": {
          "usePressure": true,
          "pressureMin": 0.03,
          "pressureCurve": [
            [
              0,
              0
            ],
            [
              0.3169,
              0.6948
            ],
            [
              1,
              1
            ]
          ],
          "useTilt": false,
          "tiltMin": 0,
          "invertTilt": false,
          "useVelocity": false,
          "velocityMin": 0,
          "invertVelocity": false,
          "useRandom": false,
          "randomMin": 0
        },
        "densitySensor": {
          "usePressure": false,
          "pressureMin": 0,
          "useTilt": false,
          "tiltMin": 0,
          "invertTilt": false,
          "useVelocity": false,
          "velocityMin": 0,
          "invertVelocity": false,
          "useRandom": true,
          "randomMin": 0
        }
      },
      "useGpu": true
    }
  },
  {
    "id": "deco-grass",
    "category": "deco-background",
    "name": "Grass",
    "badge": "Background",
    "badgeBg": "bg-emerald-500/15",
    "badgeText": "text-emerald-300",
    "badgeBorder": "border-emerald-500/30",
    "desc": "Randomized grass tuft scatter for ground and foliage",
    "icon": "sparkles",
    "staticTips": [
      {
        "assetPath": "brushes/decoration/background/grass_0.png",
        "width": 300,
        "height": 258
      },
      {
        "assetPath": "brushes/decoration/background/grass_1.png",
        "width": 300,
        "height": 254
      }
    ],
    "settings": {
      "size": 250,
      "brushSizeUnit": 0,
      "minSizeFactor": 0.85,
      "opacity": 1,
      "flow": 1,
      "adjustDensityByGap": false,
      "blendTipsMode": "darken",
      "brushCombineMode": "normal",
      "spacing": 0.5,
      "hardness": 1,
      "thickness": 1,
      "thicknessVertical": true,
      "antiAlias": 1,
      "stabilization": 2,
      "postCorrection": 0,
      "sharpCorners": false,
      "smoothing": true,
      "usePressure": false,
      "useVelocity": false,
      "useTilt": false,
      "sizeSensor": {
        "usePressure": false,
        "pressureMin": 0.2,
        "useTilt": false,
        "tiltMin": 0,
        "invertTilt": false,
        "useVelocity": false,
        "velocityMin": 0,
        "invertVelocity": false,
        "useRandom": true,
        "randomMin": 0.85
      },
      "intervalSensor": {
        "usePressure": true,
        "pressureMin": 0.6,
        "pressureCurve": [
          [
            0,
            1
          ],
          [
            0.7455,
            0.0091
          ],
          [
            0.7545,
            0
          ],
          [
            1,
            0
          ]
        ],
        "useTilt": false,
        "tiltMin": 0,
        "invertTilt": false,
        "useVelocity": false,
        "velocityMin": 0,
        "invertVelocity": false,
        "useRandom": false,
        "randomMin": 0.2
      },
      "flipH": "alternate",
      "subTipOrder": "random",
      "spray": {
        "enabled": true,
        "size": 150,
        "density": 2,
        "bias": 0.5,
        "sizeSensor": {
          "usePressure": true,
          "pressureMin": 0.5,
          "pressureCurve": [
            [
              0,
              0.1
            ],
            [
              0.7364,
              1
            ],
            [
              0.7455,
              1
            ],
            [
              1,
              1
            ]
          ],
          "useTilt": false,
          "tiltMin": 0,
          "invertTilt": false,
          "useVelocity": false,
          "velocityMin": 0,
          "invertVelocity": false,
          "useRandom": false,
          "randomMin": 0.8
        },
        "densitySensor": {
          "usePressure": true,
          "pressureMin": 0.1,
          "pressureCurve": [
            [
              0,
              0.1273
            ],
            [
              0.6,
              1
            ],
            [
              0.6091,
              1
            ],
            [
              1,
              1
            ]
          ],
          "useTilt": false,
          "tiltMin": 0,
          "invertTilt": false,
          "useVelocity": false,
          "velocityMin": 0,
          "invertVelocity": false,
          "useRandom": false,
          "randomMin": 0.45
        }
      },
      "useGpu": true
    }
  },
  {
    "id": "deco-trees",
    "category": "deco-background",
    "name": "Trees",
    "badge": "Background",
    "badgeBg": "bg-emerald-500/15",
    "badgeText": "text-emerald-300",
    "badgeBorder": "border-emerald-500/30",
    "desc": "Multi-tip tree silhouettes for instant forest backgrounds",
    "icon": "sparkles",
    "staticTips": [
      {
        "assetPath": "brushes/decoration/background/trees_0.png",
        "width": 177,
        "height": 300
      },
      {
        "assetPath": "brushes/decoration/background/trees_1.png",
        "width": 236,
        "height": 300
      },
      {
        "assetPath": "brushes/decoration/background/trees_2.png",
        "width": 115,
        "height": 300
      },
      {
        "assetPath": "brushes/decoration/background/trees_3.png",
        "width": 236,
        "height": 300
      },
      {
        "assetPath": "brushes/decoration/background/trees_4.png",
        "width": 216,
        "height": 300
      }
    ],
    "settings": {
      "size": 400,
      "brushSizeUnit": 0,
      "minSizeFactor": 0,
      "opacity": 1,
      "flow": 1,
      "adjustDensityByGap": false,
      "blendTipsMode": "darken",
      "brushCombineMode": "normal",
      "spacing": 0.7,
      "hardness": 1,
      "thickness": 1,
      "thicknessVertical": true,
      "antiAlias": 2,
      "stabilization": 2,
      "postCorrection": 0,
      "sharpCorners": false,
      "smoothing": true,
      "usePressure": false,
      "useVelocity": false,
      "useTilt": false,
      "sizeSensor": {
        "usePressure": false,
        "pressureMin": 0,
        "useTilt": false,
        "tiltMin": 0,
        "invertTilt": false,
        "useVelocity": false,
        "velocityMin": 0,
        "invertVelocity": false,
        "useRandom": false,
        "randomMin": 0
      },
      "intervalSensor": {
        "usePressure": false,
        "pressureMin": 0,
        "useTilt": false,
        "tiltMin": 0,
        "invertTilt": false,
        "useVelocity": false,
        "velocityMin": 0,
        "invertVelocity": false,
        "useRandom": true,
        "randomMin": 0.5
      },
      "flipH": "alternate",
      "subTipOrder": "random",
      "useGpu": true
    }
  },
  {
    "id": "deco-star-lace",
    "category": "deco-clothing",
    "name": "Star Lace",
    "badge": "Clothing",
    "badgeBg": "bg-pink-500/15",
    "badgeText": "text-pink-300",
    "badgeBorder": "border-pink-500/30",
    "desc": "Continuous ribbon star-pattern lace trim",
    "icon": "sparkles",
    "staticTips": [
      {
        "assetPath": "brushes/decoration/clothing/star-lace_0.png",
        "width": 300,
        "height": 199
      }
    ],
    "settings": {
      "size": 300,
      "brushSizeUnit": 0,
      "minSizeFactor": 0,
      "opacity": 1,
      "flow": 1,
      "adjustDensityByGap": false,
      "blendTipsMode": "darken",
      "brushCombineMode": "normal",
      "spacing": 0.1,
      "hardness": 1,
      "thickness": 1,
      "thicknessVertical": false,
      "antiAlias": 1,
      "stabilization": 6,
      "postCorrection": 0,
      "sharpCorners": false,
      "smoothing": true,
      "usePressure": false,
      "useVelocity": false,
      "useTilt": false,
      "sizeSensor": {
        "usePressure": false,
        "pressureMin": 0,
        "useTilt": false,
        "tiltMin": 0,
        "invertTilt": false,
        "useVelocity": false,
        "velocityMin": 0,
        "invertVelocity": false,
        "useRandom": false,
        "randomMin": 0
      },
      "customTipAngle": 84.5,
      "subTipOrder": "sequential",
      "isRibbon": true,
      "useGpu": true
    }
  },
  {
    "id": "deco-sakura-lace",
    "category": "deco-clothing",
    "name": "Sakura Lace",
    "badge": "Clothing",
    "badgeBg": "bg-pink-500/15",
    "badgeText": "text-pink-300",
    "badgeBorder": "border-pink-500/30",
    "desc": "Continuous ribbon cherry-petal lace trim",
    "icon": "sparkles",
    "staticTips": [
      {
        "assetPath": "brushes/decoration/clothing/sakura-lace_0.png",
        "width": 300,
        "height": 144
      }
    ],
    "settings": {
      "size": 300,
      "brushSizeUnit": 0,
      "minSizeFactor": 0,
      "opacity": 1,
      "flow": 1,
      "adjustDensityByGap": false,
      "blendTipsMode": "darken",
      "brushCombineMode": "normal",
      "spacing": 0.1,
      "hardness": 1,
      "thickness": 1,
      "thicknessVertical": false,
      "antiAlias": 1,
      "stabilization": 6,
      "postCorrection": 0,
      "sharpCorners": false,
      "smoothing": true,
      "usePressure": false,
      "useVelocity": false,
      "useTilt": false,
      "sizeSensor": {
        "usePressure": false,
        "pressureMin": 0,
        "useTilt": false,
        "tiltMin": 0,
        "invertTilt": false,
        "useVelocity": false,
        "velocityMin": 0,
        "invertVelocity": false,
        "useRandom": false,
        "randomMin": 0
      },
      "customTipAngle": 84.5,
      "subTipOrder": "sequential",
      "isRibbon": true,
      "useGpu": true
    }
  },
  {
    "id": "deco-cross-lace",
    "category": "deco-clothing",
    "name": "Cross Lace",
    "badge": "Clothing",
    "badgeBg": "bg-pink-500/15",
    "badgeText": "text-pink-300",
    "badgeBorder": "border-pink-500/30",
    "desc": "Continuous ribbon gothic cross lace trim",
    "icon": "sparkles",
    "staticTips": [
      {
        "assetPath": "brushes/decoration/clothing/cross-lace_0.png",
        "width": 300,
        "height": 107
      }
    ],
    "settings": {
      "size": 300,
      "brushSizeUnit": 0,
      "minSizeFactor": 0,
      "opacity": 1,
      "flow": 1,
      "adjustDensityByGap": false,
      "blendTipsMode": "darken",
      "brushCombineMode": "normal",
      "spacing": 0.1,
      "hardness": 1,
      "thickness": 1,
      "thicknessVertical": false,
      "antiAlias": 1,
      "stabilization": 6,
      "postCorrection": 0,
      "sharpCorners": false,
      "smoothing": true,
      "usePressure": false,
      "useVelocity": false,
      "useTilt": false,
      "sizeSensor": {
        "usePressure": false,
        "pressureMin": 0,
        "useTilt": false,
        "tiltMin": 0,
        "invertTilt": false,
        "useVelocity": false,
        "velocityMin": 0,
        "invertVelocity": false,
        "useRandom": false,
        "randomMin": 0
      },
      "customTipAngle": 84.5,
      "subTipOrder": "sequential",
      "isRibbon": true,
      "useGpu": true
    }
  },
  {
    "id": "deco-rope-ribbon",
    "category": "deco-clothing",
    "name": "Rope Ribbon",
    "badge": "Clothing",
    "badgeBg": "bg-pink-500/15",
    "badgeText": "text-pink-300",
    "badgeBorder": "border-pink-500/30",
    "desc": "Dual-tone twisted rope ribbon trim",
    "icon": "sparkles",
    "staticTips": [
      {
        "assetPath": "brushes/decoration/clothing/rope-ribbon_0.png",
        "width": 90,
        "height": 101,
        "isDualToneTip": true
      }
    ],
    "settings": {
      "size": 100,
      "brushSizeUnit": 0,
      "minSizeFactor": 0,
      "opacity": 1,
      "flow": 1,
      "adjustDensityByGap": false,
      "blendTipsMode": "darken",
      "brushCombineMode": "normal",
      "spacing": 0.1,
      "hardness": 1,
      "thickness": 1,
      "thicknessVertical": true,
      "antiAlias": 2,
      "stabilization": 10,
      "postCorrection": 0,
      "sharpCorners": false,
      "smoothing": true,
      "usePressure": false,
      "useVelocity": false,
      "useTilt": false,
      "sizeSensor": {
        "usePressure": false,
        "pressureMin": 0,
        "useTilt": false,
        "tiltMin": 0,
        "invertTilt": false,
        "useVelocity": false,
        "velocityMin": 0,
        "invertVelocity": false,
        "useRandom": false,
        "randomMin": 0
      },
      "subTipOrder": "sequential",
      "isRibbon": true,
      "isDualToneTip": true,
      "useGpu": true
    }
  },
  {
    "id": "deco-sheer-scallop",
    "category": "deco-clothing",
    "name": "Sheer Scallop",
    "badge": "Clothing",
    "badgeBg": "bg-pink-500/15",
    "badgeText": "text-pink-300",
    "badgeBorder": "border-pink-500/30",
    "desc": "Dual-tone delicate sheer scalloped lace ribbon",
    "icon": "sparkles",
    "staticTips": [
      {
        "assetPath": "brushes/decoration/clothing/sheer-scallop_0.png",
        "width": 176,
        "height": 138,
        "isDualToneTip": true
      }
    ],
    "settings": {
      "size": 475.8,
      "brushSizeUnit": 0,
      "minSizeFactor": 0,
      "opacity": 1,
      "flow": 1,
      "adjustDensityByGap": false,
      "blendTipsMode": "darken",
      "brushCombineMode": "normal",
      "spacing": 0.1,
      "hardness": 1,
      "thickness": 1,
      "thicknessVertical": true,
      "antiAlias": 2,
      "stabilization": 10,
      "postCorrection": 0,
      "sharpCorners": false,
      "smoothing": true,
      "usePressure": false,
      "useVelocity": false,
      "useTilt": false,
      "sizeSensor": {
        "usePressure": false,
        "pressureMin": 0,
        "useTilt": false,
        "tiltMin": 0,
        "invertTilt": false,
        "useVelocity": false,
        "velocityMin": 0,
        "invertVelocity": false,
        "useRandom": false,
        "randomMin": 0
      },
      "subTipOrder": "sequential",
      "isRibbon": true,
      "isDualToneTip": true,
      "useGpu": true
    }
  },
  {
    "id": "deco-scallop-trim-lace",
    "category": "deco-clothing",
    "name": "Scallop Trim Lace",
    "badge": "Clothing",
    "badgeBg": "bg-pink-500/15",
    "badgeText": "text-pink-300",
    "badgeBorder": "border-pink-500/30",
    "desc": "Dual-tone scalloped trim lace ribbon",
    "icon": "sparkles",
    "staticTips": [
      {
        "assetPath": "brushes/decoration/clothing/scallop-trim-lace_0.png",
        "width": 93,
        "height": 111,
        "isDualToneTip": true
      }
    ],
    "settings": {
      "size": 285.2,
      "brushSizeUnit": 0,
      "minSizeFactor": 0,
      "opacity": 1,
      "flow": 1,
      "adjustDensityByGap": false,
      "blendTipsMode": "darken",
      "brushCombineMode": "normal",
      "spacing": 0.1,
      "hardness": 1,
      "thickness": 1,
      "thicknessVertical": true,
      "antiAlias": 2,
      "stabilization": 10,
      "postCorrection": 0,
      "sharpCorners": false,
      "smoothing": true,
      "usePressure": false,
      "useVelocity": false,
      "useTilt": false,
      "sizeSensor": {
        "usePressure": false,
        "pressureMin": 0,
        "useTilt": false,
        "tiltMin": 0,
        "invertTilt": false,
        "useVelocity": false,
        "velocityMin": 0,
        "invertVelocity": false,
        "useRandom": false,
        "randomMin": 0
      },
      "subTipOrder": "sequential",
      "isRibbon": true,
      "isDualToneTip": true,
      "useGpu": true
    }
  },
  {
    "id": "deco-scallop-lace",
    "category": "deco-clothing",
    "name": "Scallop Lace",
    "badge": "Clothing",
    "badgeBg": "bg-pink-500/15",
    "badgeText": "text-pink-300",
    "badgeBorder": "border-pink-500/30",
    "desc": "Dual-tone classic scallop lace ribbon",
    "icon": "sparkles",
    "staticTips": [
      {
        "assetPath": "brushes/decoration/clothing/scallop-lace_0.png",
        "width": 115,
        "height": 150,
        "isDualToneTip": true
      }
    ],
    "settings": {
      "size": 254.1,
      "brushSizeUnit": 0,
      "minSizeFactor": 0,
      "opacity": 1,
      "flow": 1,
      "adjustDensityByGap": false,
      "blendTipsMode": "darken",
      "brushCombineMode": "normal",
      "spacing": 0.1,
      "hardness": 1,
      "thickness": 1,
      "thicknessVertical": true,
      "antiAlias": 2,
      "stabilization": 10,
      "postCorrection": 0,
      "sharpCorners": false,
      "smoothing": true,
      "usePressure": false,
      "useVelocity": false,
      "useTilt": false,
      "sizeSensor": {
        "usePressure": false,
        "pressureMin": 0,
        "useTilt": false,
        "tiltMin": 0,
        "invertTilt": false,
        "useVelocity": false,
        "velocityMin": 0,
        "invertVelocity": false,
        "useRandom": false,
        "randomMin": 0
      },
      "subTipOrder": "sequential",
      "isRibbon": true,
      "isDualToneTip": true,
      "useGpu": true
    }
  },
  {
    "id": "deco-ornate-scallop",
    "category": "deco-clothing",
    "name": "Ornate Scallop",
    "badge": "Clothing",
    "badgeBg": "bg-pink-500/15",
    "badgeText": "text-pink-300",
    "badgeBorder": "border-pink-500/30",
    "desc": "Dual-tone ornate scalloped lace ribbon",
    "icon": "sparkles",
    "staticTips": [
      {
        "assetPath": "brushes/decoration/clothing/ornate-scallop_0.png",
        "width": 215,
        "height": 252,
        "isDualToneTip": true
      }
    ],
    "settings": {
      "size": 250,
      "brushSizeUnit": 0,
      "minSizeFactor": 0,
      "opacity": 1,
      "flow": 1,
      "adjustDensityByGap": false,
      "blendTipsMode": "darken",
      "brushCombineMode": "normal",
      "spacing": 0.1,
      "hardness": 1,
      "thickness": 1,
      "thicknessVertical": true,
      "antiAlias": 2,
      "stabilization": 10,
      "postCorrection": 0,
      "sharpCorners": false,
      "smoothing": true,
      "usePressure": false,
      "useVelocity": false,
      "useTilt": false,
      "sizeSensor": {
        "usePressure": false,
        "pressureMin": 0,
        "useTilt": false,
        "tiltMin": 0,
        "invertTilt": false,
        "useVelocity": false,
        "velocityMin": 0,
        "invertVelocity": false,
        "useRandom": false,
        "randomMin": 0
      },
      "subTipOrder": "sequential",
      "isRibbon": true,
      "isDualToneTip": true,
      "useGpu": true
    }
  },
  {
    "id": "deco-simple-lace",
    "category": "deco-clothing",
    "name": "Simple Lace",
    "badge": "Clothing",
    "badgeBg": "bg-pink-500/15",
    "badgeText": "text-pink-300",
    "badgeBorder": "border-pink-500/30",
    "desc": "Dual-tone clean simple lace trim ribbon",
    "icon": "sparkles",
    "staticTips": [
      {
        "assetPath": "brushes/decoration/clothing/simple-lace_0.png",
        "width": 109,
        "height": 151,
        "isDualToneTip": true
      }
    ],
    "settings": {
      "size": 299.7,
      "brushSizeUnit": 0,
      "minSizeFactor": 0,
      "opacity": 1,
      "flow": 1,
      "adjustDensityByGap": false,
      "blendTipsMode": "darken",
      "brushCombineMode": "normal",
      "spacing": 0.1,
      "hardness": 1,
      "thickness": 1,
      "thicknessVertical": true,
      "antiAlias": 2,
      "stabilization": 10,
      "postCorrection": 0,
      "sharpCorners": false,
      "smoothing": true,
      "usePressure": false,
      "useVelocity": false,
      "useTilt": false,
      "sizeSensor": {
        "usePressure": false,
        "pressureMin": 0,
        "useTilt": false,
        "tiltMin": 0,
        "invertTilt": false,
        "useVelocity": false,
        "velocityMin": 0,
        "invertVelocity": false,
        "useRandom": false,
        "randomMin": 0
      },
      "subTipOrder": "sequential",
      "isRibbon": true,
      "isDualToneTip": true,
      "useGpu": true
    }
  },
  {
    "id": "deco-decorative-rope",
    "category": "deco-clothing",
    "name": "Decorative Rope",
    "badge": "Clothing",
    "badgeBg": "bg-pink-500/15",
    "badgeText": "text-pink-300",
    "badgeBorder": "border-pink-500/30",
    "desc": "Dual-tone braided decorative cord ribbon",
    "icon": "sparkles",
    "staticTips": [
      {
        "assetPath": "brushes/decoration/clothing/decorative-rope_0.png",
        "width": 70,
        "height": 115,
        "isDualToneTip": true
      }
    ],
    "settings": {
      "size": 314.9,
      "brushSizeUnit": 0,
      "minSizeFactor": 0,
      "opacity": 1,
      "flow": 1,
      "adjustDensityByGap": false,
      "blendTipsMode": "darken",
      "brushCombineMode": "normal",
      "spacing": 0.019,
      "hardness": 1,
      "thickness": 1,
      "thicknessVertical": false,
      "antiAlias": 2,
      "stabilization": 50,
      "postCorrection": 0,
      "sharpCorners": false,
      "smoothing": true,
      "usePressure": true,
      "useVelocity": false,
      "useTilt": false,
      "pressureCurve": [
        [
          0,
          0
        ],
        [
          0.2636,
          0.5091
        ],
        [
          1,
          1
        ]
      ],
      "sizeSensor": {
        "usePressure": true,
        "pressureMin": 0,
        "pressureCurve": [
          [
            0,
            0
          ],
          [
            0.2636,
            0.5091
          ],
          [
            1,
            1
          ]
        ],
        "useTilt": false,
        "tiltMin": 0,
        "invertTilt": false,
        "useVelocity": false,
        "velocityMin": 0,
        "invertVelocity": false,
        "useRandom": false,
        "randomMin": 0
      },
      "subTipOrder": "sequential",
      "isRibbon": true,
      "isDualToneTip": true,
      "useGpu": true
    }
  },
  {
    "id": "deco-rose-trim",
    "category": "deco-clothing",
    "name": "Rose Trim",
    "badge": "Clothing",
    "badgeBg": "bg-pink-500/15",
    "badgeText": "text-pink-300",
    "badgeBorder": "border-pink-500/30",
    "desc": "Dual-tone rose floral lace trim ribbon",
    "icon": "sparkles",
    "staticTips": [
      {
        "assetPath": "brushes/decoration/clothing/rose-trim_0.png",
        "width": 100,
        "height": 151,
        "isDualToneTip": true
      }
    ],
    "settings": {
      "size": 396.8,
      "brushSizeUnit": 0,
      "minSizeFactor": 0,
      "opacity": 1,
      "flow": 1,
      "adjustDensityByGap": false,
      "blendTipsMode": "darken",
      "brushCombineMode": "normal",
      "spacing": 0.1,
      "hardness": 1,
      "thickness": 1,
      "thicknessVertical": true,
      "antiAlias": 2,
      "stabilization": 10,
      "postCorrection": 0,
      "sharpCorners": false,
      "smoothing": true,
      "usePressure": false,
      "useVelocity": false,
      "useTilt": false,
      "sizeSensor": {
        "usePressure": false,
        "pressureMin": 0,
        "useTilt": false,
        "tiltMin": 0,
        "invertTilt": false,
        "useVelocity": false,
        "velocityMin": 0,
        "invertVelocity": false,
        "useRandom": false,
        "randomMin": 0
      },
      "subTipOrder": "sequential",
      "isRibbon": true,
      "isDualToneTip": true,
      "useGpu": true
    }
  },
  {
    "id": "deco-standard-lace-1",
    "category": "deco-clothing",
    "name": "Standard Lace 1",
    "badge": "Clothing",
    "badgeBg": "bg-pink-500/15",
    "badgeText": "text-pink-300",
    "badgeBorder": "border-pink-500/30",
    "desc": "Detailed eyelet ribbon lace trim",
    "icon": "sparkles",
    "staticTips": [
      {
        "assetPath": "brushes/decoration/clothing/standard-lace-1_0.png",
        "width": 300,
        "height": 246
      }
    ],
    "settings": {
      "size": 157.4,
      "brushSizeUnit": 0,
      "minSizeFactor": 0,
      "opacity": 1,
      "flow": 1,
      "adjustDensityByGap": false,
      "blendTipsMode": "darken",
      "brushCombineMode": "normal",
      "spacing": 0.1,
      "hardness": 1,
      "thickness": 1,
      "thicknessVertical": true,
      "antiAlias": 2,
      "stabilization": 2,
      "postCorrection": 5,
      "sharpCorners": false,
      "smoothing": true,
      "usePressure": false,
      "useVelocity": false,
      "useTilt": false,
      "sizeSensor": {
        "usePressure": false,
        "pressureMin": 0,
        "useTilt": false,
        "tiltMin": 0,
        "invertTilt": false,
        "useVelocity": false,
        "velocityMin": 0,
        "invertVelocity": false,
        "useRandom": false,
        "randomMin": 0
      },
      "customTipAngle": 90,
      "subTipOrder": "sequential",
      "isRibbon": true,
      "useGpu": true
    }
  },
  {
    "id": "deco-standard-lace-2",
    "category": "deco-clothing",
    "name": "Standard Lace 2",
    "badge": "Clothing",
    "badgeBg": "bg-pink-500/15",
    "badgeText": "text-pink-300",
    "badgeBorder": "border-pink-500/30",
    "desc": "Wide floral scallop ribbon lace",
    "icon": "sparkles",
    "staticTips": [
      {
        "assetPath": "brushes/decoration/clothing/standard-lace-2_0.png",
        "width": 277,
        "height": 300
      }
    ],
    "settings": {
      "size": 325.5,
      "brushSizeUnit": 0,
      "minSizeFactor": 0,
      "opacity": 1,
      "flow": 1,
      "adjustDensityByGap": false,
      "blendTipsMode": "darken",
      "brushCombineMode": "normal",
      "spacing": 0.1,
      "hardness": 1,
      "thickness": 1,
      "thicknessVertical": true,
      "antiAlias": 2,
      "stabilization": 2,
      "postCorrection": 5,
      "sharpCorners": false,
      "smoothing": true,
      "usePressure": false,
      "useVelocity": false,
      "useTilt": false,
      "sizeSensor": {
        "usePressure": false,
        "pressureMin": 0,
        "useTilt": false,
        "tiltMin": 0,
        "invertTilt": false,
        "useVelocity": false,
        "velocityMin": 0,
        "invertVelocity": false,
        "useRandom": false,
        "randomMin": 0
      },
      "customTipAngle": 90,
      "subTipOrder": "sequential",
      "isRibbon": true,
      "useGpu": true
    }
  },
  {
    "id": "deco-standard-lace-3",
    "category": "deco-clothing",
    "name": "Standard Lace 3",
    "badge": "Clothing",
    "badgeBg": "bg-pink-500/15",
    "badgeText": "text-pink-300",
    "badgeBorder": "border-pink-500/30",
    "desc": "Fine scalloped border ribbon lace",
    "icon": "sparkles",
    "staticTips": [
      {
        "assetPath": "brushes/decoration/clothing/standard-lace-3_0.png",
        "width": 300,
        "height": 205
      }
    ],
    "settings": {
      "size": 113.2,
      "brushSizeUnit": 0,
      "minSizeFactor": 0,
      "opacity": 1,
      "flow": 1,
      "adjustDensityByGap": false,
      "blendTipsMode": "darken",
      "brushCombineMode": "normal",
      "spacing": 0.1,
      "hardness": 1,
      "thickness": 1,
      "thicknessVertical": true,
      "antiAlias": 2,
      "stabilization": 2,
      "postCorrection": 5,
      "sharpCorners": false,
      "smoothing": true,
      "usePressure": false,
      "useVelocity": false,
      "useTilt": false,
      "sizeSensor": {
        "usePressure": false,
        "pressureMin": 0,
        "useTilt": false,
        "tiltMin": 0,
        "invertTilt": false,
        "useVelocity": false,
        "velocityMin": 0,
        "invertVelocity": false,
        "useRandom": false,
        "randomMin": 0
      },
      "customTipAngle": 90,
      "subTipOrder": "sequential",
      "isRibbon": true,
      "useGpu": true
    }
  },
  {
    "id": "deco-standard-lace-4",
    "category": "deco-clothing",
    "name": "Standard Lace 4",
    "badge": "Clothing",
    "badgeBg": "bg-pink-500/15",
    "badgeText": "text-pink-300",
    "badgeBorder": "border-pink-500/30",
    "desc": "Ornate embroidery ribbon lace",
    "icon": "sparkles",
    "staticTips": [
      {
        "assetPath": "brushes/decoration/clothing/standard-lace-4_0.png",
        "width": 300,
        "height": 243
      }
    ],
    "settings": {
      "size": 219,
      "brushSizeUnit": 0,
      "minSizeFactor": 0,
      "opacity": 1,
      "flow": 1,
      "adjustDensityByGap": false,
      "blendTipsMode": "darken",
      "brushCombineMode": "normal",
      "spacing": 0.1,
      "hardness": 1,
      "thickness": 1,
      "thicknessVertical": true,
      "antiAlias": 2,
      "stabilization": 2,
      "postCorrection": 5,
      "sharpCorners": false,
      "smoothing": true,
      "usePressure": false,
      "useVelocity": false,
      "useTilt": false,
      "sizeSensor": {
        "usePressure": false,
        "pressureMin": 0,
        "useTilt": false,
        "tiltMin": 0,
        "invertTilt": false,
        "useVelocity": false,
        "velocityMin": 0,
        "invertVelocity": false,
        "useRandom": false,
        "randomMin": 0
      },
      "customTipAngle": 90,
      "subTipOrder": "sequential",
      "isRibbon": true,
      "useGpu": true
    }
  },
  {
    "id": "deco-standard-lace-5",
    "category": "deco-clothing",
    "name": "Standard Lace 5",
    "badge": "Clothing",
    "badgeBg": "bg-pink-500/15",
    "badgeText": "text-pink-300",
    "badgeBorder": "border-pink-500/30",
    "desc": "Delicate frill border ribbon lace",
    "icon": "sparkles",
    "staticTips": [
      {
        "assetPath": "brushes/decoration/clothing/standard-lace-5_0.png",
        "width": 300,
        "height": 240
      }
    ],
    "settings": {
      "size": 140.3,
      "brushSizeUnit": 0,
      "minSizeFactor": 0,
      "opacity": 1,
      "flow": 1,
      "adjustDensityByGap": false,
      "blendTipsMode": "darken",
      "brushCombineMode": "normal",
      "spacing": 0.1,
      "hardness": 1,
      "thickness": 1,
      "thicknessVertical": true,
      "antiAlias": 2,
      "stabilization": 2,
      "postCorrection": 5,
      "sharpCorners": false,
      "smoothing": true,
      "usePressure": false,
      "useVelocity": false,
      "useTilt": false,
      "sizeSensor": {
        "usePressure": false,
        "pressureMin": 0,
        "useTilt": false,
        "tiltMin": 0,
        "invertTilt": false,
        "useVelocity": false,
        "velocityMin": 0,
        "invertVelocity": false,
        "useRandom": false,
        "randomMin": 0
      },
      "customTipAngle": 270,
      "subTipOrder": "sequential",
      "isRibbon": true,
      "useGpu": true
    }
  },
  {
    "id": "deco-standard-lace-6",
    "category": "deco-clothing",
    "name": "Standard Lace 6",
    "badge": "Clothing",
    "badgeBg": "bg-pink-500/15",
    "badgeText": "text-pink-300",
    "badgeBorder": "border-pink-500/30",
    "desc": "Layered crochet ribbon lace",
    "icon": "sparkles",
    "staticTips": [
      {
        "assetPath": "brushes/decoration/clothing/standard-lace-6_0.png",
        "width": 300,
        "height": 243
      }
    ],
    "settings": {
      "size": 359.4,
      "brushSizeUnit": 0,
      "minSizeFactor": 0,
      "opacity": 1,
      "flow": 1,
      "adjustDensityByGap": false,
      "blendTipsMode": "darken",
      "brushCombineMode": "normal",
      "spacing": 0.1,
      "hardness": 1,
      "thickness": 1,
      "thicknessVertical": true,
      "antiAlias": 2,
      "stabilization": 2,
      "postCorrection": 5,
      "sharpCorners": false,
      "smoothing": true,
      "usePressure": false,
      "useVelocity": false,
      "useTilt": false,
      "sizeSensor": {
        "usePressure": false,
        "pressureMin": 0,
        "useTilt": false,
        "tiltMin": 0,
        "invertTilt": false,
        "useVelocity": false,
        "velocityMin": 0,
        "invertVelocity": false,
        "useRandom": false,
        "randomMin": 0
      },
      "customTipAngle": 90,
      "subTipOrder": "sequential",
      "isRibbon": true,
      "useGpu": true
    }
  },
  {
    "id": "deco-classic-lace",
    "category": "deco-clothing",
    "name": "Classic Lace",
    "badge": "Clothing",
    "badgeBg": "bg-pink-500/15",
    "badgeText": "text-pink-300",
    "badgeBorder": "border-pink-500/30",
    "desc": "Classic frilled ribbon lace",
    "icon": "sparkles",
    "staticTips": [
      {
        "assetPath": "brushes/decoration/clothing/classic-lace_0.png",
        "width": 300,
        "height": 295
      }
    ],
    "settings": {
      "size": 211.9,
      "brushSizeUnit": 0,
      "minSizeFactor": 0,
      "opacity": 1,
      "flow": 1,
      "adjustDensityByGap": false,
      "blendTipsMode": "darken",
      "brushCombineMode": "normal",
      "spacing": 0.1,
      "hardness": 1,
      "thickness": 1,
      "thicknessVertical": true,
      "antiAlias": 1,
      "stabilization": 5,
      "postCorrection": 0,
      "sharpCorners": false,
      "smoothing": true,
      "usePressure": false,
      "useVelocity": false,
      "useTilt": false,
      "sizeSensor": {
        "usePressure": false,
        "pressureMin": 0,
        "useTilt": false,
        "tiltMin": 0,
        "invertTilt": false,
        "useVelocity": false,
        "velocityMin": 0,
        "invertVelocity": false,
        "useRandom": false,
        "randomMin": 0
      },
      "customTipAngle": 90,
      "subTipOrder": "sequential",
      "isRibbon": true,
      "useGpu": true
    }
  },
  {
    "id": "deco-bloodstain",
    "category": "deco-effect",
    "name": "Bloodstain",
    "badge": "Effect",
    "badgeBg": "bg-violet-500/15",
    "badgeText": "text-violet-300",
    "badgeBorder": "border-violet-500/30",
    "desc": "Multi-tip directional splatter and bloodstain spray",
    "icon": "sparkles",
    "staticTips": [
      {
        "assetPath": "brushes/decoration/effect/bloodstain_0.png",
        "width": 300,
        "height": 300
      },
      {
        "assetPath": "brushes/decoration/effect/bloodstain_1.png",
        "width": 300,
        "height": 300
      },
      {
        "assetPath": "brushes/decoration/effect/bloodstain_2.png",
        "width": 300,
        "height": 300
      },
      {
        "assetPath": "brushes/decoration/effect/bloodstain_3.png",
        "width": 300,
        "height": 300
      },
      {
        "assetPath": "brushes/decoration/effect/bloodstain_4.png",
        "width": 300,
        "height": 300
      },
      {
        "assetPath": "brushes/decoration/effect/bloodstain_5.png",
        "width": 300,
        "height": 300
      },
      {
        "assetPath": "brushes/decoration/effect/bloodstain_6.png",
        "width": 300,
        "height": 300
      }
    ],
    "settings": {
      "size": 300,
      "brushSizeUnit": 0,
      "minSizeFactor": 0,
      "opacity": 1,
      "flow": 1,
      "adjustDensityByGap": false,
      "blendTipsMode": "darken",
      "brushCombineMode": "normal",
      "spacing": 0.8,
      "hardness": 1,
      "thickness": 1,
      "thicknessVertical": true,
      "thicknessSensor": {
        "usePressure": false,
        "pressureMin": 0,
        "useTilt": false,
        "tiltMin": 0,
        "invertTilt": false,
        "useVelocity": true,
        "velocityMin": 0.23,
        "velocityCurve": [
          [
            0,
            1
          ],
          [
            1,
            0
          ]
        ],
        "invertVelocity": false,
        "useRandom": false,
        "randomMin": 0.7
      },
      "antiAlias": 1,
      "stabilization": 0,
      "postCorrection": 0,
      "sharpCorners": false,
      "smoothing": true,
      "usePressure": true,
      "useVelocity": false,
      "useTilt": false,
      "pressureCurve": [
        [
          0,
          0
        ],
        [
          0.364,
          0.0439
        ],
        [
          0.5263,
          1
        ],
        [
          1,
          1
        ]
      ],
      "sizeSensor": {
        "usePressure": true,
        "pressureMin": 0,
        "pressureCurve": [
          [
            0,
            0
          ],
          [
            0.364,
            0.0439
          ],
          [
            0.5263,
            1
          ],
          [
            1,
            1
          ]
        ],
        "useTilt": false,
        "tiltMin": 0,
        "invertTilt": false,
        "useVelocity": false,
        "velocityMin": 1,
        "invertVelocity": false,
        "useRandom": false,
        "randomMin": 0.71
      },
      "intervalSensor": {
        "usePressure": true,
        "pressureMin": 0.3,
        "pressureCurve": [
          [
            0,
            1
          ],
          [
            0.0091,
            1
          ],
          [
            1,
            0
          ]
        ],
        "useTilt": false,
        "tiltMin": 0,
        "invertTilt": false,
        "useVelocity": true,
        "velocityMin": 0.5,
        "velocityCurve": [
          [
            0,
            1
          ],
          [
            1,
            0
          ]
        ],
        "invertVelocity": false,
        "useRandom": false,
        "randomMin": 0.86
      },
      "customTipAngle": 90,
      "customTipAngleDynamics": "direction",
      "flipH": "alternate",
      "flipV": "alternate",
      "subTipOrder": "random",
      "spray": {
        "enabled": true,
        "size": 400,
        "density": 2,
        "bias": 1,
        "sizeSensor": {
          "usePressure": true,
          "pressureMin": 0,
          "pressureCurve": [
            [
              0,
              0
            ],
            [
              0.2895,
              0.0351
            ],
            [
              0.5351,
              1
            ],
            [
              1,
              1
            ]
          ],
          "useTilt": false,
          "tiltMin": 0,
          "invertTilt": false,
          "useVelocity": true,
          "velocityMin": 0.2,
          "velocityCurve": [
            [
              0,
              1
            ],
            [
              1,
              0
            ]
          ],
          "invertVelocity": false,
          "useRandom": true,
          "randomMin": 0.5
        },
        "densitySensor": {
          "usePressure": true,
          "pressureMin": 0.18,
          "pressureCurve": [
            [
              0,
              0
            ],
            [
              1,
              1
            ]
          ],
          "useTilt": false,
          "tiltMin": 0,
          "invertTilt": false,
          "useVelocity": true,
          "velocityMin": 0.2,
          "velocityCurve": [
            [
              0,
              1
            ],
            [
              1,
              0
            ]
          ],
          "invertVelocity": false,
          "useRandom": false,
          "randomMin": 0
        }
      },
      "useGpu": true
    }
  },
  {
    "id": "deco-cherry",
    "category": "deco-effect",
    "name": "Cherry",
    "badge": "Effect",
    "badgeBg": "bg-violet-500/15",
    "badgeText": "text-violet-300",
    "badgeBorder": "border-violet-500/30",
    "desc": "Dual-tone fluttering cherry blossom petals",
    "icon": "sparkles",
    "staticTips": [
      {
        "assetPath": "brushes/decoration/effect/cherry_0.png",
        "width": 298,
        "height": 300,
        "isDualToneTip": true
      },
      {
        "assetPath": "brushes/decoration/effect/cherry_1.png",
        "width": 298,
        "height": 300,
        "isDualToneTip": true
      },
      {
        "assetPath": "brushes/decoration/effect/cherry_2.png",
        "width": 297,
        "height": 300,
        "isDualToneTip": true
      }
    ],
    "settings": {
      "size": 300,
      "brushSizeUnit": 0,
      "minSizeFactor": 0.85,
      "opacity": 1,
      "flow": 1,
      "adjustDensityByGap": false,
      "blendTipsMode": "darken",
      "brushCombineMode": "normal",
      "spacing": 1.2,
      "hardness": 1,
      "thickness": 1,
      "thicknessVertical": true,
      "antiAlias": 1,
      "stabilization": 2,
      "postCorrection": 0,
      "sharpCorners": false,
      "smoothing": true,
      "usePressure": false,
      "useVelocity": false,
      "useTilt": false,
      "sizeSensor": {
        "usePressure": false,
        "pressureMin": 0,
        "useTilt": false,
        "tiltMin": 0,
        "invertTilt": false,
        "useVelocity": false,
        "velocityMin": 0,
        "invertVelocity": false,
        "useRandom": true,
        "randomMin": 0.85
      },
      "intervalSensor": {
        "usePressure": false,
        "pressureMin": 0,
        "useTilt": false,
        "tiltMin": 0,
        "invertTilt": false,
        "useVelocity": false,
        "velocityMin": 0,
        "invertVelocity": false,
        "useRandom": true,
        "randomMin": 0.52
      },
      "customTipAngleDynamics": "direction-random",
      "customTipRotationRandomScale": 1,
      "flipH": "alternate",
      "flipV": "alternate",
      "subTipOrder": "random",
      "isDualToneTip": true,
      "useGpu": true
    }
  },
  {
    "id": "deco-feather",
    "category": "deco-effect",
    "name": "Feather",
    "badge": "Effect",
    "badgeBg": "bg-violet-500/15",
    "badgeText": "text-violet-300",
    "badgeBorder": "border-violet-500/30",
    "desc": "Multi-tip floating feathers with gentle spray scatter",
    "icon": "sparkles",
    "staticTips": [
      {
        "assetPath": "brushes/decoration/effect/feather_0.png",
        "width": 138,
        "height": 300
      },
      {
        "assetPath": "brushes/decoration/effect/feather_1.png",
        "width": 300,
        "height": 268
      },
      {
        "assetPath": "brushes/decoration/effect/feather_2.png",
        "width": 188,
        "height": 300
      },
      {
        "assetPath": "brushes/decoration/effect/feather_3.png",
        "width": 188,
        "height": 300
      }
    ],
    "settings": {
      "size": 200,
      "brushSizeUnit": 0,
      "minSizeFactor": 0,
      "opacity": 0.8,
      "flow": 1,
      "adjustDensityByGap": false,
      "blendTipsMode": "darken",
      "brushCombineMode": "normal",
      "spacing": 1.5,
      "hardness": 1,
      "thickness": 1.5,
      "thicknessVertical": true,
      "antiAlias": 2,
      "stabilization": 2,
      "postCorrection": 0,
      "sharpCorners": false,
      "smoothing": true,
      "usePressure": false,
      "useVelocity": false,
      "useTilt": false,
      "sizeSensor": {
        "usePressure": false,
        "pressureMin": 0,
        "useTilt": false,
        "tiltMin": 1,
        "invertTilt": false,
        "useVelocity": false,
        "velocityMin": 0,
        "invertVelocity": false,
        "useRandom": false,
        "randomMin": 0
      },
      "subTipOrder": "sequential",
      "spray": {
        "enabled": true,
        "size": 120,
        "density": 2,
        "bias": 0,
        "sizeSensor": {
          "usePressure": false,
          "pressureMin": 0,
          "useTilt": false,
          "tiltMin": 1,
          "invertTilt": false,
          "useVelocity": false,
          "velocityMin": 0,
          "invertVelocity": false,
          "useRandom": true,
          "randomMin": 0.4
        },
        "densitySensor": {
          "usePressure": false,
          "pressureMin": 0,
          "useTilt": false,
          "tiltMin": 0,
          "invertTilt": false,
          "useVelocity": false,
          "velocityMin": 0,
          "invertVelocity": false,
          "useRandom": true,
          "randomMin": 0
        }
      },
      "useGpu": true
    }
  },
  {
    "id": "deco-roses",
    "category": "deco-effect",
    "name": "Roses",
    "badge": "Effect",
    "badgeBg": "bg-violet-500/15",
    "badgeText": "text-violet-300",
    "badgeBorder": "border-violet-500/30",
    "desc": "Multi-tip dual-tone blooming roses scatter",
    "icon": "sparkles",
    "staticTips": [
      {
        "assetPath": "brushes/decoration/effect/roses_0.png",
        "width": 300,
        "height": 294,
        "isDualToneTip": true
      },
      {
        "assetPath": "brushes/decoration/effect/roses_1.png",
        "width": 284,
        "height": 300,
        "isDualToneTip": true
      },
      {
        "assetPath": "brushes/decoration/effect/roses_2.png",
        "width": 300,
        "height": 297,
        "isDualToneTip": true
      },
      {
        "assetPath": "brushes/decoration/effect/roses_3.png",
        "width": 214,
        "height": 300,
        "isDualToneTip": true
      },
      {
        "assetPath": "brushes/decoration/effect/roses_4.png",
        "width": 272,
        "height": 300,
        "isDualToneTip": true
      },
      {
        "assetPath": "brushes/decoration/effect/roses_5.png",
        "width": 300,
        "height": 294,
        "isDualToneTip": true
      },
      {
        "assetPath": "brushes/decoration/effect/roses_6.png",
        "width": 300,
        "height": 228,
        "isDualToneTip": true
      },
      {
        "assetPath": "brushes/decoration/effect/roses_7.png",
        "width": 297,
        "height": 300,
        "isDualToneTip": true
      }
    ],
    "settings": {
      "size": 755,
      "brushSizeUnit": 0,
      "minSizeFactor": 0,
      "opacity": 1,
      "flow": 1,
      "adjustDensityByGap": false,
      "blendTipsMode": "darken",
      "brushCombineMode": "normal",
      "spacing": 0.64,
      "hardness": 1,
      "thickness": 1,
      "thicknessVertical": false,
      "antiAlias": 3,
      "stabilization": 0,
      "postCorrection": 0,
      "sharpCorners": false,
      "smoothing": true,
      "usePressure": false,
      "useVelocity": false,
      "useTilt": true,
      "sizeSensor": {
        "usePressure": false,
        "pressureMin": 0,
        "useTilt": false,
        "tiltMin": 0,
        "invertTilt": false,
        "useVelocity": false,
        "velocityMin": 0,
        "invertVelocity": false,
        "useRandom": false,
        "randomMin": 0
      },
      "customTipAngleDynamics": "tilt",
      "subTipOrder": "random",
      "isDualToneTip": true,
      "useGpu": true
    }
  }
];

const DECORATION_PRESET_ID_SET = new Set<string>(DECORATION_BRUSHES.map((b) => b.id));

export function isDecorationPresetId(presetId: string | undefined | null): boolean {
  return Boolean(presetId && DECORATION_PRESET_ID_SET.has(presetId));
}

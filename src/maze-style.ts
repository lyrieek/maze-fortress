import { createHexRng, normalizeHex, pick, range } from './hex';

export type TimeOfDay = 'morning' | 'noon' | 'night';
export type WallPattern = 'masonry' | 'stone' | 'fluted' | 'panel';
export type FloorPattern = 'tiles' | 'cobble' | 'checker' | 'slate';

export interface MazeStyleParams {
    hex: string;
    timeOfDay: TimeOfDay;
    themeName: string;
    wallColor: string;
    wallPattern: WallPattern;
    wallRoughness: number;
    floorColor: string;
    floorPattern: FloorPattern;
    floorRoughness: number;
    groundColor: string;
    ambientColor: string;
    sunColor: string;
    sunIntensity: number;
    sunRotation: [number, number, number];
    skyColor: string;
    fogColor: string;
    /** Linear fog range in follow camera mode. */
    fogStart: number;
    fogEnd: number;
    /** Multiplier applied to fogStart/fogEnd in overview mode so distant overview remains readable at night. */
    overviewFogScale: number;
    flashlightEnabled: boolean;
    flashlightColor: string;
    flashlightIntensity: number;
}

interface StyleTheme {
    name: string;
    wallColors: readonly string[];
    floorColors: readonly string[];
    groundColors: readonly string[];
    ambientColors: readonly string[];
    sunColors: readonly string[];
    skyColors: readonly string[];
    flashlightColors?: readonly string[];
}

const TIME_OF_DAY_LABELS: Record<TimeOfDay, string> = {
    morning: '早上',
    noon: '中午',
    night: '夜晚',
};

const MORNING_THEMES: readonly StyleTheme[] = [
    {
        name: '晨曦砂岩',
        wallColors: ['#d4b48c', '#c9a67d', '#debda0'],
        floorColors: ['#6e6156', '#5e534b', '#756658'],
        groundColors: ['#2a2623', '#23201e'],
        ambientColors: ['#66728a', '#6e768c'],
        sunColors: ['#ffd8a6', '#ffe0b5'],
        skyColors: ['#7b93b0', '#879cb8'],
    },
    {
        name: '朝露青石',
        wallColors: ['#9eb5b0', '#8fa8a6', '#acc2bc'],
        floorColors: ['#4a5c63', '#42535c', '#52656b'],
        groundColors: ['#1b252b', '#172026'],
        ambientColors: ['#5c7088', '#647991'],
        sunColors: ['#ffe4bd', '#ffd5a8'],
        skyColors: ['#7794ad', '#85a0b8'],
    },
    {
        name: '曙光暖砖',
        wallColors: ['#c98b78', '#bd7e6c', '#d49a87'],
        floorColors: ['#57505c', '#4c4652', '#615966'],
        groundColors: ['#221f26', '#1c1a21'],
        ambientColors: ['#686e8a', '#707591'],
        sunColors: ['#ffd09e', '#ffddb8'],
        skyColors: ['#828ea8', '#8e98b0'],
    },
    {
        name: '浅雾林墙',
        wallColors: ['#a3b899', '#94ab8a', '#b1c4a7'],
        floorColors: ['#4c5749', '#424d40', '#566152'],
        groundColors: ['#1b211a', '#161c16'],
        ambientColors: ['#5d7382', '#667c8a'],
        sunColors: ['#ffe6bd', '#ffdab0'],
        skyColors: ['#7d9ba6', '#89a5b0'],
    },
];

const NOON_THEMES: readonly StyleTheme[] = [
    {
        name: '晴空石堡',
        wallColors: ['#a8bad4', '#9ab0cf', '#b7c7de'],
        floorColors: ['#4a5975', '#41506b', '#526280'],
        groundColors: ['#182233', '#141d2b'],
        ambientColors: ['#7086ab', '#788eb3'],
        sunColors: ['#fff7e8', '#ffffff'],
        skyColors: ['#5a82b0', '#678fbd'],
    },
    {
        name: '白昼大理石',
        wallColors: ['#d8dde6', '#cfd6e0', '#e1e5ed'],
        floorColors: ['#636e82', '#596478', '#6c778c'],
        groundColors: ['#202633', '#1b202b'],
        ambientColors: ['#788cab', '#8094b3'],
        sunColors: ['#fffaf0', '#ffffff'],
        skyColors: ['#658ec2', '#7299c9'],
    },
    {
        name: '艳阳沙城',
        wallColors: ['#dbb582', '#cfa672', '#e3c191'],
        floorColors: ['#7a624a', '#6e5741', '#856c52'],
        groundColors: ['#292018', '#211a13'],
        ambientColors: ['#7a8499', '#828ba1'],
        sunColors: ['#fff3d6', '#fffae8'],
        skyColors: ['#5f89bd', '#6d95c7'],
    },
    {
        name: '碧玉方城',
        wallColors: ['#7eb5ab', '#70a89e', '#8ec2b8'],
        floorColors: ['#3b5957', '#334f4d', '#436361'],
        groundColors: ['#132121', '#0f1c1c'],
        ambientColors: ['#6b879e', '#738fa6'],
        sunColors: ['#fff8eb', '#ffffff'],
        skyColors: ['#5884ad', '#6590b8'],
    },
];

const NIGHT_THEMES: readonly StyleTheme[] = [
    {
        name: '暗夜玄石',
        wallColors: ['#6a7a96', '#5e6e8a', '#7484a1'],
        floorColors: ['#323d52', '#2b3547', '#38445c'],
        groundColors: ['#090d17', '#070b14'],
        ambientColors: ['#1d2842', '#202c47'],
        sunColors: ['#82a8f0', '#8eb2f5'],
        skyColors: ['#060a14', '#080c17'],
        flashlightColors: ['#fff2cc', '#ffe9b3'],
    },
    {
        name: '幽蓝古堡',
        wallColors: ['#5f789c', '#536c8f', '#6b84a8'],
        floorColors: ['#2a3952', '#243147', '#30415e'],
        groundColors: ['#070b17', '#050914'],
        ambientColors: ['#1a2745', '#1f2e52'],
        sunColors: ['#7aa4f7', '#8cb4ff'],
        skyColors: ['#050914', '#070c1a'],
        flashlightColors: ['#fff6db', '#ffedb8'],
    },
    {
        name: '星夜灰岩',
        wallColors: ['#787e8f', '#6c7282', '#82899c'],
        floorColors: ['#353a47', '#2e3340', '#3d4352'],
        groundColors: ['#0a0c14', '#080a12'],
        ambientColors: ['#20263b', '#242b42'],
        sunColors: ['#92aee8', '#9eb8ed'],
        skyColors: ['#070912', '#090b15'],
        flashlightColors: ['#fff0c2', '#ffe8a8'],
    },
    {
        name: '雾夜苔砖',
        wallColors: ['#5d7875', '#526b69', '#698582'],
        floorColors: ['#2a3b3c', '#243334', '#314546'],
        groundColors: ['#070e10', '#050b0d'],
        ambientColors: ['#182933', '#1c303b'],
        sunColors: ['#80b0d9', '#8cbbe3'],
        skyColors: ['#050b0f', '#070f14'],
        flashlightColors: ['#fff4d1', '#ffeab3'],
    },
];

const THEMES_BY_TIME: Record<TimeOfDay, readonly StyleTheme[]> = {
    morning: MORNING_THEMES,
    noon: NOON_THEMES,
    night: NIGHT_THEMES,
};

const TIME_CATEGORIES: readonly TimeOfDay[] = ['morning', 'noon', 'night'];
const WALL_PATTERNS: readonly WallPattern[] = ['masonry', 'stone', 'fluted', 'panel'];
const FLOOR_PATTERNS: readonly FloorPattern[] = ['tiles', 'cobble', 'checker', 'slate'];

/** Deterministically derives maze visual & lighting style from a 4-digit HEX code. */
export function mazeStyleFromHex(rawHex: string): MazeStyleParams {
    const hex = normalizeHex(rawHex) ?? '0000';
    const rng = createHexRng(hex, 0x51a7);

    const timeOfDay = pick(TIME_CATEGORIES, rng);
    const theme = pick(THEMES_BY_TIME[timeOfDay], rng);
    const wallColor = pick(theme.wallColors, rng);
    const wallPattern = pick(WALL_PATTERNS, rng);
    const floorColor = pick(theme.floorColors, rng);
    const floorPattern = pick(FLOOR_PATTERNS, rng);
    const groundColor = pick(theme.groundColors, rng);
    const ambientColor = pick(theme.ambientColors, rng);
    const sunColor = pick(theme.sunColors, rng);
    const skyColor = pick(theme.skyColors, rng);

    const yawSign = rng() < 0.5 ? 1 : -1;

    if (timeOfDay === 'morning') {
        const sunAlt = range(14, 21, rng);
        return {
            hex,
            timeOfDay,
            themeName: theme.name,
            wallColor,
            wallPattern,
            wallRoughness: range(0.76, 0.88, rng),
            floorColor,
            floorPattern,
            floorRoughness: range(0.88, 0.96, rng),
            groundColor,
            ambientColor,
            sunColor,
            sunIntensity: range(1.75, 2.05, rng),
            sunRotation: [-(90 - sunAlt), yawSign * range(18, 38, rng), 0],
            skyColor,
            fogColor: skyColor,
            fogStart: range(36, 48, rng),
            fogEnd: range(135, 165, rng),
            overviewFogScale: 1,
            flashlightEnabled: false,
            flashlightColor: '#fff2cc',
            flashlightIntensity: 0,
        };
    }

    if (timeOfDay === 'noon') {
        const sunAlt = range(50, 66, rng);
        return {
            hex,
            timeOfDay,
            themeName: theme.name,
            wallColor,
            wallPattern,
            wallRoughness: range(0.72, 0.85, rng),
            floorColor,
            floorPattern,
            floorRoughness: range(0.86, 0.95, rng),
            groundColor,
            ambientColor,
            sunColor,
            sunIntensity: range(2.25, 2.55, rng),
            sunRotation: [-(90 - sunAlt), yawSign * range(14, 34, rng), 0],
            skyColor,
            fogColor: skyColor,
            fogStart: range(85, 110, rng),
            fogEnd: range(210, 250, rng),
            overviewFogScale: 1,
            flashlightEnabled: false,
            flashlightColor: '#fff2cc',
            flashlightIntensity: 0,
        };
    }

    const flashlightColor = theme.flashlightColors ? pick(theme.flashlightColors, rng) : '#fff2cc';
    const moonAlt = range(15, 23, rng);
    return {
        hex,
        timeOfDay,
        themeName: theme.name,
        wallColor,
        wallPattern,
        wallRoughness: range(0.78, 0.9, rng),
        floorColor,
        floorPattern,
        floorRoughness: range(0.88, 0.96, rng),
        groundColor,
        ambientColor,
        sunColor,
        sunIntensity: range(0.26, 0.34, rng),
        sunRotation: [-(90 - moonAlt), yawSign * range(16, 36, rng), 0],
        skyColor,
        fogColor: skyColor,
        fogStart: range(9, 12, rng),
        fogEnd: range(25, 31, rng),
        overviewFogScale: 2.35,
        flashlightEnabled: true,
        flashlightColor,
        flashlightIntensity: range(6.2, 7.2, rng),
    };
}

/** Short human-readable style summary for the HUD. */
export function describeMazeStyle(style: MazeStyleParams): string {
    const base = `${TIME_OF_DAY_LABELS[style.timeOfDay]} · ${style.themeName}`;
    return style.flashlightEnabled ? `${base} · 手电筒` : base;
}

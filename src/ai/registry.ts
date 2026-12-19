import type { MazeAIBenchmarkOptions, MazeAIController, MazeAIRegistryAPI } from './ai-api';
import { benchmarkMazeAIs } from './benchmark';
import { ExplorerAI } from './explorer-ai';
import { mazeBot as deepseekBot } from './impl/deepseek-impl';
import { geminiTriangulator } from './impl/gemini-neon-impl';
import { gpt6MazeNavigator } from './impl/gpt6-impl';
import { grokNavigator } from './impl/grok-impl';
import { hy4Tremaux } from './impl/hy4-impl';
import { nemotronSolver } from './impl/nemotron-impl';
import { qwenSolverV1 } from './impl/qwen-impl';

const bots = new Map<string, MazeAIController>();
const defaultBot = new ExplorerAI();
bots.set(defaultBot.id, defaultBot);
bots.set(deepseekBot.id, deepseekBot);
bots.set(qwenSolverV1.id, qwenSolverV1);
bots.set(hy4Tremaux.id, hy4Tremaux);
bots.set(geminiTriangulator.id, geminiTriangulator);
bots.set(gpt6MazeNavigator.id, gpt6MazeNavigator);
bots.set(grokNavigator.id, grokNavigator);
bots.set(nemotronSolver.id, nemotronSolver);

let activeBotId = defaultBot.id;
const listeners = new Set<(bot: MazeAIController) => void>();

export function registerMazeAI(bot: MazeAIController): void {
    bots.set(bot.id, bot);
}

export function listMazeAIs(): MazeAIController[] {
    return [...bots.values()];
}

export function getActiveMazeAI(): MazeAIController {
    return bots.get(activeBotId) ?? defaultBot;
}

export function setActiveMazeAI(id: string): boolean {
    const bot = bots.get(id);
    if (!bot) return false;
    activeBotId = bot.id;
    for (const listener of listeners) listener(bot);
    return true;
}

export function onActiveMazeAIChange(listener: (bot: MazeAIController) => void): () => void {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

/** Exposes `window.mazeAI` for runtime registration, switching, and benchmarking of custom AI bots. */
export function exposeMazeAIRegistry(): MazeAIRegistryAPI {
    const api: MazeAIRegistryAPI = {
        register: (bot) => registerMazeAI(bot),
        list: () => listMazeAIs().map(({ id, name, author, description }) => ({ id, name, author, description })),
        getActiveId: () => activeBotId,
        setActive: (id) => setActiveMazeAI(id),
        benchmark: (options?: MazeAIBenchmarkOptions) => benchmarkMazeAIs(listMazeAIs(), options),
    };
    (window as unknown as { mazeAI: MazeAIRegistryAPI }).mazeAI = api;
    return api;
}

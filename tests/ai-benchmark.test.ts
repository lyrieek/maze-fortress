import assert from 'node:assert/strict';
import test from 'node:test';
import { createServer, type ViteDevServer } from 'vite';
import type { MazeAIBenchmarkOptions, MazeAIBenchmarkResult, MazeAIController } from '../src/ai/ai-api';

interface RegistryModule {
    listMazeAIs(): MazeAIController[];
}

interface BenchmarkModule {
    benchmarkMazeAIs(
        bots: readonly MazeAIController[],
        options?: MazeAIBenchmarkOptions,
    ): Promise<MazeAIBenchmarkResult[]>;
}

function evaluateGrade(r: MazeAIBenchmarkResult): string {
    const clearRate = r.totalRuns > 0 ? r.clearedRuns / r.totalRuns : 0;
    if (clearRate === 1 && r.avgGameTime <= 45 && r.pathRatio <= 1.6) return 'S';
    if (clearRate === 1 && r.avgGameTime <= 75) return 'A';
    if (clearRate >= 0.8) return 'B';
    if (clearRate > 0) return 'C';
    return 'D';
}

const BENCHMARK_SEEDS = ['A1B2', 'C3D4', 'E5F6', '789A', '4F2C', '1D3E', '9A0B', '5C7D', '2E4F', '8B6A'];

test('benchmark all registered maze AIs on 32x32 (10 runs) without hanging', { timeout: 120_000 }, async () => {
    const server: ViteDevServer = await createServer({
        server: { middlewareMode: true },
        appType: 'custom',
        logLevel: 'silent',
    });

    try {
        const registry = (await server.ssrLoadModule('/src/ai/registry.ts')) as RegistryModule;
        const { benchmarkMazeAIs } = (await server.ssrLoadModule('/src/ai/benchmark.ts')) as BenchmarkModule;

        const bots = registry.listMazeAIs();
        assert.ok(bots.length >= 8, `Expected at least 8 registered AIs, got ${bots.length}`);

        const results = await benchmarkMazeAIs(bots, { size: 32, seeds: BENCHMARK_SEEDS, maxGameTime: 300 });
        assert.equal(results.length, bots.length);

        const summary = results.map((r, idx) => ({
            排名: idx + 1,
            评级: evaluateGrade(r),
            名称: r.name,
            ID: r.id,
            作者: r.author,
            通关: `${r.clearedRuns}/${r.totalRuns}`,
            平均耗时s: r.avgGameTime,
            平均步数: r.avgSteps,
            路径倍率: `${r.pathRatio}x`,
            指南针: r.avgCompassUses,
            冲刺: r.avgDashUses,
        }));

        console.log('\n=== Maze Fortress AI 32x32 (10关) 快速评测成绩单 ===');
        console.table(summary);

        for (const r of results) {
            assert.equal(r.totalRuns, BENCHMARK_SEEDS.length);
            assert.ok(Number.isFinite(r.avgGameTime));
        }
    } finally {
        await server.close();
    }
});

import { describe, expect, it, vi } from "vitest";
import type { RunRequest } from "@forge/protocol";
import type { RuntimePolicy } from "@forge/agent-profile";
import {
  finalTextToArtifactRef,
  ForgeAgentStepExecutor,
  forgeAgentRunInput,
  runRequestToRunSpec,
  type ForgeAgentRunFn,
} from "./forge-agent-adapter.js";
import type { StepExecutionInput } from "./executor-types.js";

describe("forge agent adapter", () => {
  it("maps cwd + message to one forge.agent step", () => {
    expect(
      runRequestToRunSpec({ cwd: "/repo", message: "fix it" }, fixedIds()),
    ).toMatchObject({
      objective: "fix it",
      policyContext: {},
      steps: [{ kind: "forge.agent", input: { cwd: "/repo", message: "fix it" } }],
    });
  });

  it("forwards autoApply and companyWorkItemId into the durable step", () => {
    expect(
      runRequestToRunSpec(
        {
          cwd: "/repo",
          message: "fix it",
          autoApply: true,
          companyWorkItemId: "work_1",
        },
        fixedIds(),
      ).steps[0]?.input,
    ).toMatchObject({
      autoApply: true,
      companyWorkItemId: "work_1",
    });
  });

  it("forwards requestedDaemonTools into the durable step", () => {
    expect(
      forgeAgentRunInput({
        cwd: "/repo",
        message: "publish",
        requestedDaemonTools: ["connector_publish", "connector_list_publish_accounts"],
      }),
    ).toMatchObject({
      requestedDaemonTools: [
        "connector_publish",
        "connector_list_publish_accounts",
      ],
    });
  });

  it("auto-applies company runs even when the stored step omitted autoApply", async () => {
    const run = vi.fn<ForgeAgentRunFn>().mockResolvedValue({
      sessionId: "session-unattended",
      finalText: "done",
    });
    const adapter = new ForgeAgentStepExecutor({
      run,
      unattendedFromRun: (runId) =>
        runId === "run-1" ? { companyWorkItemId: "work_1" } : undefined,
    });
    await adapter.execute(stepInput(), new AbortController().signal);
    expect(run).toHaveBeenCalledWith(
      expect.objectContaining({
        autoApply: true,
        companyWorkItemId: "work_1",
      }),
      expect.any(Function),
      expect.any(AbortSignal),
      undefined,
    );
  });

  it.each([undefined, "different", "work_1"])(
    "only delivers employee tools for a matching company run (%s)",
    async (workItem) => {
      const run = vi.fn<ForgeAgentRunFn>().mockResolvedValue({ sessionId: "s", finalText: "" });
      const executor = new ForgeAgentStepExecutor({
        run,
        unattendedFromRun: () => workItem ? { companyWorkItemId: workItem } : undefined,
      });
      const tools = ["connector_list_publish_accounts", "connector_publish"];
      await executor.execute({
        ...stepInput(),
        input: { cwd: "/repo", message: "列账号", companyWorkItemId: "work_1", requestedDaemonTools: tools },
      }, new AbortController().signal);
      expect(run).toHaveBeenCalledOnce();
      expect(run.mock.calls[0][0].requestedDaemonTools).toEqual(workItem === "work_1" ? tools : undefined);
    },
  );

  it("stores finalText as an output artifact reference", async () => {
    const adapter = new ForgeAgentStepExecutor({
      run: vi.fn<ForgeAgentRunFn>().mockResolvedValue({
        sessionId: "session-1",
        finalText: "done",
      }),
    });
    const outcome = await adapter.execute(stepInput(), new AbortController().signal);
    expect(outcome).toMatchObject({
      state: "succeeded",
      outputRef: expect.stringMatching(/^artifact:session:session-1:[a-f0-9]{16}$/),
    });
  });

  it("forwards legacy agent events through the optional bridge", async () => {
    const emitAgentEvent = vi.fn();
    const adapter = new ForgeAgentStepExecutor({
      emitAgentEvent,
      run: vi.fn<ForgeAgentRunFn>().mockImplementation(async (_req, emit) => {
        emit({ type: "status", phase: "model", message: "working" });
        return { sessionId: "session-2", finalText: "ok" };
      }),
    });
    await adapter.execute(stepInput(), new AbortController().signal);
    expect(emitAgentEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "status", message: "working" }),
      expect.objectContaining({
        runId: "run-1",
        stepId: "step-1",
        attemptId: "attempt-1",
      }),
    );
  });

  it("supplies durable execution links to the production event bridge", async () => {
    const emitAgentEvent = vi.fn();
    const adapter = new ForgeAgentStepExecutor({
      emitAgentEvent,
      run: vi.fn<ForgeAgentRunFn>().mockImplementation(async (_req, emit) => {
        emit({ type: "text_delta", sessionId: "session-2", delta: "pong" });
        return { sessionId: "session-2", finalText: "pong" };
      }),
    });

    await adapter.execute(stepInput(), new AbortController().signal);

    expect(emitAgentEvent).toHaveBeenCalledWith(
      { type: "text_delta", sessionId: "session-2", delta: "pong" },
      {
        runId: "run-1",
        stepId: "step-1",
        attemptId: "attempt-1",
      },
    );
  });

  it("stamps session_start and done with the durable run id", async () => {
    const emitAgentEvent = vi.fn();
    const adapter = new ForgeAgentStepExecutor({
      emitAgentEvent,
      run: vi.fn<ForgeAgentRunFn>().mockImplementation(async (_req, emit) => {
        emit({ type: "session_start", sessionId: "session-2", cwd: "/repo" });
        emit({ type: "done", sessionId: "session-2", finalText: "ok" });
        return { sessionId: "session-2", finalText: "ok" };
      }),
    });
    await adapter.execute(stepInput(), new AbortController().signal);
    expect(emitAgentEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "session_start", runId: "run-1" }),
      expect.anything(),
    );
    expect(emitAgentEvent).toHaveBeenCalledWith(
      expect.objectContaining({ type: "done", runId: "run-1" }),
      expect.anything(),
    );
  });

  it("forwards the governed profile runtime policy to the real legacy runtime boundary", async () => {
    const runtimePolicy: RuntimePolicy = {
      model: "profile-model",
      dynamicStatus: { modelHeartbeatIntervalMs: 25 },
      contextCompression: { triggerTokenEstimate: 100, tokenBudget: 50 },
    };
    let receivedPolicy: RuntimePolicy | undefined;
    const adapter = new ForgeAgentStepExecutor({
      run: async (_request, _emit, _signal, policy) => {
        receivedPolicy = policy;
        return { sessionId: "session-policy", finalText: "done" };
      },
    });

    await adapter.execute(
      { ...stepInput(), runtimePolicy },
      new AbortController().signal,
    );

    expect(receivedPolicy).toEqual(runtimePolicy);
  });

  it("fails interrupted agent steps on daemon restart instead of parking them", async () => {
    const adapter = new ForgeAgentStepExecutor({
      run: vi.fn<ForgeAgentRunFn>().mockResolvedValue({
        sessionId: "session-1",
        finalText: "done",
      }),
    });
    const outcome = await adapter.reconcile!(stepInput());
    expect(outcome).toMatchObject({
      state: "failed",
      retryable: false,
      error: { code: "CORE_INTERRUPTED" },
    });
  });

  it("reconciles interrupted agent steps when a finished reply can be recovered", async () => {
    const recovered = {
      sessionId: "session-1",
      finalText: "已完成整合交稿。前后端契约已对齐，smoke 与 typecheck 通过。",
    };
    const adapter = new ForgeAgentStepExecutor({
      run: vi.fn<ForgeAgentRunFn>(),
      recoverResult: () => recovered,
      persistResult: () => "forge-result:recovered",
    });
    const outcome = await adapter.reconcile!(stepInput());
    expect(outcome).toEqual({
      state: "succeeded",
      outputRef: "forge-result:recovered",
    });
  });

  it("hashes final text deterministically", () => {
    expect(finalTextToArtifactRef("s1", "hello")).toBe(
      finalTextToArtifactRef("s1", "hello"),
    );
    expect(finalTextToArtifactRef("s1", "hello")).not.toBe(
      finalTextToArtifactRef("s1", "world"),
    );
  });

  it("keeps company digital-employee persona fields on durable step input", () => {
    const input = forgeAgentRunInput({
      cwd: "/tmp/app",
      message: "审查",
      companyWorkItemId: "work_1",
      personaExpected: true,
      personaPrompt: "你是沈清，代码审查工程师。",
      personaLabel: "沈清 · 代码审查工程师",
    });
    expect(input).toMatchObject({
      companyWorkItemId: "work_1",
      personaExpected: true,
      personaPrompt: "你是沈清，代码审查工程师。",
      personaLabel: "沈清 · 代码审查工程师",
    });
  });
});

function fixedIds(): { runId(): string; correlationId(): string; stepId(): string } {
  return {
    runId: () => "run-1",
    correlationId: () => "corr-1",
    stepId: () => "step-1",
  };
}

function stepInput(): StepExecutionInput {
  return {
    runId: "run-1",
    stepId: "step-1",
    attemptId: "attempt-1",
    attemptNumber: 1,
    kind: "forge.agent",
    input: { cwd: "/repo", message: "fix it" } satisfies RunRequest,
    timeoutMs: 60_000,
  };
}

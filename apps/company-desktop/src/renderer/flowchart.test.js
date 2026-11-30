import { describe, expect, it } from "vitest";
import { layoutFlowchart, parseFlowchart } from "./flowchart.js";

const SAMPLE = `
flowchart TD
A["首页"] --> B["语音打车"]
A --> C["常用地点（新增）"]
B --> D["目的地选择页"]
C --> D
D --> E["展示5条预设：市人民医院门诊楼、城北人民医院、回家、附近菜市场、去子女家"]
E --> F["附近菜市场"]
E --> G["去子女家"]
E --> H["其他3条预设"]
F --> I["沿用现有目的地确认/叫车流程"]
G --> I
H --> I
I --> J["完成或返回"]
`;

describe("requirement flowcharts", () => {
  it("turns a mermaid flowchart into boxes a person can read", () => {
    const graph = layoutFlowchart(SAMPLE);
    expect(graph).toBeTruthy();
    const labels = graph.nodes.map((node) => node.label);
    expect(labels).toContain("首页");
    expect(labels).toContain("常用地点（新增）");
    expect(labels).toContain("完成或返回");
    const home = graph.nodes.find((node) => node.label === "首页");
    const voice = graph.nodes.find((node) => node.label === "语音打车");
    expect(voice.y).toBeGreaterThan(home.y);
    expect(graph.edges.length).toBe(12);
  });

  it("leaves ordinary code blocks alone", () => {
    expect(parseFlowchart("const a = 1;\nconsole.log(a);")).toBeNull();
    expect(layoutFlowchart("```\nnot a chart\n```")).toBeNull();
  });

  it("keeps a hostile label as text, not markup", () => {
    const graph = parseFlowchart('flowchart TD\nA["<img src=x>"] --> B["下一步"]');
    expect(graph.nodes.get("A")).toBe("<img src=x>");
  });
});

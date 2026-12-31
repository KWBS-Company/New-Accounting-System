import { test } from "node:test";
import assert from "node:assert/strict";
import { AIMessage, HumanMessage, SystemMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import { withContext } from "./prompt_context.js";

const history = [new SystemMessage("user info"), new HumanMessage("old"), new AIMessage("answer")] as unknown as BaseMessage[];

test("only the latest user message changes, so the prompt prefix stays reusable", () => {
  const input = [...history, new HumanMessage("Who am I?"), new AIMessage("calling"), new ToolMessage("result", "t1")] as unknown as BaseMessage[];
  const out = withContext(input, "[1] fact");
  assert.equal(out.length, input.length);
  input.forEach((m, i) => i !== 3 && assert.equal(out[i], m));
  assert.match(out[3].text, /\[1\] fact[\s\S]*Question: Who am I\?$/);
  assert.equal(input[3].text, "Who am I?");
});

test("nothing changes without context or a user message", () => {
  assert.equal(withContext(history, ""), history);
  const none = [new SystemMessage("x")] as unknown as BaseMessage[];
  assert.equal(withContext(none, "fact"), none);
});

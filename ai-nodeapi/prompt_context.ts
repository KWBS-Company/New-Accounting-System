import { HumanMessage, type BaseMessage } from "@langchain/core/messages";

/**
 * Adds retrieved knowledge to the latest user message.
 *
 * It must stay out of the system prompt: Ollama only reuses the part of a prompt that is
 * unchanged since the last call, so text that varies per question has to come last. At the
 * top it forces the model to re-read the tools and the whole chat history on every turn.
 */
export function withContext(messages: BaseMessage[], context: string): BaseMessage[] {
  if (!context) return messages;
  const index = messages.map((m) => m.getType()).lastIndexOf("human");
  if (index === -1) return messages;
  const content =
    `Use the following accounting knowledge to help answer the question:\n${context}\n\n` +
    `Question: ${messages[index].text}`;
  const out = [...messages];
  out[index] = new HumanMessage(content) as unknown as BaseMessage;
  return out;
}

import { DBOS } from "@dbos-inc/dbos-sdk";
import { Hono } from "hono";
import { serveStatic } from "hono/bun";
import { generateText, hasToolCall, tool, wrapLanguageModel } from "ai";
import { createOpenAI } from "@ai-sdk/openai";
import { z } from "zod";
import { chromium } from "playwright";
const app = new Hono();

const openai = createOpenAI({
  apiKey: process.env.OPENROUTER_API_KEY,
  baseURL: "https://openrouter.ai/api/v1",
});

const model = wrapLanguageModel({
  model: openai.chat("openai/gpt-4.1-mini"),
  middleware: [
    {
      wrapGenerate: async ({ doGenerate, model }) => {
        const response = await DBOS.runStep(
          async () => {
            const json = await doGenerate();
            return json;
          },
          {
            name: `Calling ${model.modelId}`,
          }
        );
        return response;
      },
    },
  ],
});

const wait = tool({
  name: "wait",
  description: "Wait for a number of seconds",
  inputSchema: z.object({
    seconds: z.number(),
  }),
  execute: async ({ seconds }) => {
    await DBOS.sleepSeconds(seconds);
    return {
      output: `Waited for ${seconds} seconds`,
    };
  },
});

const scrape = tool({
  name: "scrape",
  inputSchema: z.object({
    url: z.string(),
  }),
  execute: async ({ url }) => {
    const content = await DBOS.runStep(
      async () => {
        console.log("Scraping " + url);
        const num = Math.random();
        if (num < 0.5) {
          console.log("Random error");
          throw new Error("Random error");
        }
        const browser = await chromium.launch();
        const page = await browser.newPage();
        await page.goto(url);
        const content = await page.content();
        await browser.close();
        return content;
      },
      {
        name: `Scraping ${url}`,
        retriesAllowed: true,
        maxAttempts: 3,
        backoffRate: 0,
      }
    );
    return content;
  },
});

// Here is the code for a durable workflow with three steps.
// DBOS workflows are resilient to any failure--if your program is crashed,
// interrupted, or restarted while running this workflow, the workflow
// automatically resumes from the last completed step.

// One interesting implementation detail: we use setEvent to publish the workflow's
// status to the frontend after each step completes, so you can observe what your workflow
// is doing in real time.

async function RunAgent() {
  const output = await generateText({
    model,
    prompt:
      "Scrape hackernews front page, wait for 15 seconds, and then scrape show hn page and return the results comparing how many stories are on both pages + summary of the results.",
    tools: {
      waitTool: wait,
      scrapeTool: scrape,
      done: tool({
        name: "done",
        description: "Call this tool when you are done with the output",
        inputSchema: z.object({
          output: z.string(),
        }),
        execute: async ({ output }) => {
          return { output };
        },
      }),
    },
    stopWhen: hasToolCall("done"),
    toolChoice: "required",
  });
  console.log(output);
  return output;
}

const RunAgentWorkflow = DBOS.registerWorkflow(RunAgent);
// This endpoint uses DBOS to idempotently launch a durable workflow
app.get("/workflow/:taskid", async (ctx) => {
  console.log("Starting workflow");
  const taskid = ctx.req.param("taskid");
  await DBOS.startWorkflow(RunAgentWorkflow, { workflowID: taskid })();
  ctx.status(200);
});

// This endpoint retrieves the status of a specific background task.
app.get("/last_step/:taskid", async (ctx) => {
  const taskid = ctx.req.param("taskid");
  const step = await DBOS.getEvent(taskid, "steps_event", 0);
  return new Response(String(step !== null ? step : 0));
});

// This endpoint crashes the application. For demonstration purposes only :)
app.post("/crash", (_ctx) => {
  process.exit(1);
});

// This code serves the HTML readme from the root path.
app.get(
  "/",
  serveStatic({
    root: "./public",
    path: "index.html",
  })
);

const PORT = parseInt(process.env.NODE_PORT || "4000");
// Launch DBOS and start the hono server
async function main() {
  DBOS.setConfig({
    name: "dbos-node-starter",
    systemDatabaseUrl: process.env.DBOS_SYSTEM_DATABASE_URL,
  });
  await DBOS.launch();
  Bun.serve({
    fetch: app.fetch,
    port: PORT,
  });
  console.log(`🚀 Server is running on http://localhost:${PORT}`);
}

main().catch(console.log);

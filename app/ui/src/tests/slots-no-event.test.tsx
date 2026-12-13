// @vitest-environment jsdom
//
// After «Guardar», «Guardar las ranuras» or «Probar» a slot, what the controller stores
// (`controller.slots`, `activeSlot`) has to be up to date **without waiting for the `controller` event** of the next poll. Otherwise,
// «En el mando» compares the app's new slots with the controller's old ones and shows «Sin guardar» (or does not show
// «Probar») until the next poll. Here the `controller` event goes quiet after startup.
import { describe, expect, it } from "vitest";
import type { Api } from "@/api/api";
import { createDemo } from "@/api/demo";
import { createAppStore } from "@/state";
import { createTelemetrySource } from "@/logic/telemetry";

const turn = () => new Promise((r) => setTimeout(r, 0));

async function prepare() {
  const p = createDemo({
    delay: 0,
    coverDelay: 0,
    telemetry: false,
    slots: true,
  });
  const control = { staySilent: false };
  const api = new Proxy(p.api, {
    get(t, k) {
      if (k === "listen") {
        const listen: Api["listen"] = (event, f) =>
          t.listen(event, (data) => {
            if (event === "controller" && control.staySilent) return;
            f(data);
          });
        return listen;
      }
      const v = Reflect.get(t, k, t) as unknown;
      return typeof v === "function"
        ? (v as (...a: unknown[]) => unknown).bind(t)
        : v;
    },
  });
  const source = createTelemetrySource((f) => {
    f(0);
    return 1;
  });
  const store = createAppStore({ ...p, api }, source);
  const end = await store.getState().start();
  await turn();
  control.staySilent = true;
  return { store, end, s: () => store.getState() };
}

const fromController = (
  s: ReturnType<ReturnType<typeof createAppStore>["getState"]>,
) => (s.controller?.kind === "connected" ? s.controller.slots : null);

describe("after saving, what the controller stores is up to date without the `controller` event", () => {
  it("«Save the slots»", async () => {
    const { s, end } = await prepare();
    await s().slotsGesture(3000, "sip");
    await s().saveSlots();
    await turn();
    expect(fromController(s())?.hold_ms).toBe(3000);
    expect(s().slots).toEqual(fromController(s()));
    end();
  });

  it("«Save» a profile that goes to the first free slot", async () => {
    const { s, end } = await prepare();
    await s().openStandalone({
      file: "Puff_tests.csv",
      name: "Puff tests",
    } as never);
    await s().save();
    await turn();
    expect(fromController(s())?.slots[2].file).toBe("Puff_tests.csv");
    expect(s().slots).toEqual(fromController(s()));
    end();
  });

  it("«Try» a slot", async () => {
    const { s, end } = await prepare();
    await s().activateSlot(2);
    await turn();
    expect(s().activeSlot).toBe(2);
    end();
  });
});

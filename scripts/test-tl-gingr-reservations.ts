import assert from "node:assert/strict";
import { loadTlBoardCheckedInReservations } from "../lib/tl-digi-board/gingr-reservation-services";

async function main() {
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.TL_GINGR_KEY;
  process.env.TL_GINGR_KEY = "isolated-regression-test";
  const pages: string[] = [];

  try {
    globalThis.fetch = async (_url, init) => {
      const body = init?.body as URLSearchParams;
      const page = body.get("page") ?? "";
      pages.push(page);
      assert.equal(body.get("checked_in"), "true");
      return Response.json({
        meta: { currentPage: Number(page), lastPage: 2 },
        data: page === "1"
          ? [
              { id: "checked-in", check_in_stamp: "100", check_out_stamp: "0", cancelled: "0" },
              { id: "checked-out", check_in_stamp: "100", check_out_stamp: "200" }
            ]
          : [
              { id: "canceled", checked_in: true, cancelled: true },
              { id: "future", start_date: "2080-01-01" },
              { id: "late-checkout", checked_in: true, end_date: "2000-01-01" }
            ]
      });
    };
    assert.deepEqual((await loadTlBoardCheckedInReservations()).map((record) => record.id), [
      "checked-in", "late-checkout"
    ]);
    assert.deepEqual(pages, ["1", "2"]);

    globalThis.fetch = async () => Response.json({ data: [], meta: { lastPage: 3 } });
    await assert.rejects(loadTlBoardCheckedInReservations, /pagination was incomplete/);
    console.log("test-tl-gingr-reservations: ok");
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.TL_GINGR_KEY;
    else process.env.TL_GINGR_KEY = originalKey;
  }
}

void main();

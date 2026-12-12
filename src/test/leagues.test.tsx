import type { ReactNode } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, cleanup, render, screen, waitFor, fireEvent } from "@testing-library/react";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { LeaguesPage } from "@/routes/leagues";
import { OffseasonsPage } from "@/routes/offseasons";

vi.mock("@tanstack/react-router", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tanstack/react-router")>()),
  Link: ({ params, children }: { params: { draftId: string }; children: ReactNode }) => (
    <a href={`/drafts/${params.draftId}`}>{children}</a>
  ),
}));

function renderPage(offseason = false) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      {offseason ? <OffseasonsPage /> : <LeaguesPage />}
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(private callback: (entries: { isIntersecting: boolean }[]) => void) {}
      observe() {
        this.callback([{ isIntersecting: true }]);
      }
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("API leagues", () => {
  it("loads real API names and only displays FiM leagues", async () => {
    const fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => [
        { league_id: 42, league_name: "Michigan League", is_fim: true, year: 2027 },
        { league_id: 43, league_name: "Other League", is_fim: false, year: 2027 },
        { league_id: 100, league_name: "New Michigan League", is_fim: true, year: 2027 },
      ],
    });
    vi.stubGlobal("fetch", fetch);
    renderPage();
    expect(screen.getByRole("status")).toHaveTextContent("Loading leagues");
    expect(await screen.findByText("Michigan League")).toBeInTheDocument();
    expect(screen.queryByText("Other League")).not.toBeInTheDocument();
    expect(
      screen.getAllByRole("listitem").map((item) => item.querySelector("h2")?.textContent),
    ).toEqual(["New Michigan League", "Michigan League"]);
    expect(fetch).toHaveBeenCalledWith(
      "https://api.fantasyfim.com/leagues?year=2027",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it("defaults to 2027 and refetches leagues when the year changes", async () => {
    const fetch = vi.fn(async (url: string) => {
      const year = Number(new URL(url).searchParams.get("year"));
      return {
        ok: true,
        json: async () => [
          { league_id: year, league_name: `${year} Michigan League`, is_fim: true, year },
        ],
      };
    });
    vi.stubGlobal("fetch", fetch);
    renderPage();
    const select = screen.getByRole("combobox", { name: "League year" });
    expect(select).toHaveValue("2027");
    expect(Array.from(select.querySelectorAll("option"), (option) => option.value)).toEqual([
      "2027",
      "2026",
      "2025",
    ]);
    expect(await screen.findByText("2027 Michigan League")).toBeInTheDocument();
    fireEvent.change(select, { target: { value: "2026" } });
    expect(await screen.findByText("2026 Michigan League")).toBeInTheDocument();
    expect(screen.queryByText("2027 Michigan League")).not.toBeInTheDocument();
    fireEvent.change(select, { target: { value: "2025" } });
    expect(await screen.findByText("2025 Michigan League")).toBeInTheDocument();
    expect(screen.queryByText("2026 Michigan League")).not.toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith(
      "https://api.fantasyfim.com/leagues?year=2025",
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
    fireEvent.change(select, { target: { value: "2027" } });
    expect(await screen.findByText("2027 Michigan League")).toBeInTheDocument();
    expect(select).toHaveValue("2027");
  });

  it("shows an empty state for no FiM leagues", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: true, json: async () => [] }));
    renderPage();
    expect(await screen.findByText("No FiM leagues are available yet.")).toBeInTheDocument();
  });

  it("shows failed requests as errors and lets the user retry", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce({ ok: false, status: 503 })
        .mockResolvedValueOnce({ ok: true, json: async () => [] }),
    );
    renderPage();
    expect(await screen.findByRole("alert")).toHaveTextContent("couldn’t be loaded");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() =>
      expect(screen.getByText("No FiM leagues are available yet.")).toBeInTheDocument(),
    );
  });

  it("treats malformed API data as an error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => ({ error: "unavailable" }) }),
    );
    renderPage();
    expect(await screen.findByRole("alert")).toBeInTheDocument();
  });
});

describe("Offseason leagues", () => {
  it("filters by offseason independently of FiM and sorts IDs numerically descending", async () => {
    const leagues = [
      {
        league_id: 9,
        league_name: "Earlier offseason",
        is_fim: false,
        offseason: true,
        year: 2026,
      },
      { league_id: 100, league_name: "Regular league", is_fim: true, year: 2026 },
      { league_id: 42, league_name: "Latest offseason", is_fim: true, offseason: true, year: 2026 },
      {
        league_id: 20,
        league_name: "Middle offseason",
        is_fim: false,
        offseason: true,
        year: 2026,
      },
    ];
    const fetch = vi.fn(async (url: string) => {
      const id = Number(url.match(/leagues\/(\d+)\/drafts/)?.[1]);
      return {
        ok: true,
        json: async () =>
          url === "https://api.fantasyfim.com/leagues?year=2026"
            ? leagues
            : [
                { draft_id: id * 10 + 1, league_id: id, event_key: `2026second${id}`, rounds: 3 },
                { draft_id: id * 10, league_id: id, event_key: `2026event${id}`, rounds: 2 },
              ],
      };
    });
    vi.stubGlobal("fetch", fetch);
    renderPage(true);
    expect(screen.getByRole("heading", { name: "Offseasons" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Loading offseasons");
    await screen.findByRole("link", { name: "Latest offseason" });
    expect(
      screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent),
    ).toEqual(["Latest offseason", "Middle offseason", "Earlier offseason"]);
    expect(screen.queryByRole("link", { name: /2026event42/ })).not.toBeInTheDocument();
    const card = screen.getByRole("link", { name: /Latest offseason/ });
    expect(card).toHaveAttribute("href", "/drafts/421");
    expect(card).toContainElement(screen.getByRole("heading", { name: "Latest offseason" }));
    expect(screen.getAllByRole("link")).toHaveLength(3);
    expect(fetch).toHaveBeenCalledWith(
      "https://api.fantasyfim.com/leagues/42/drafts",
      expect.anything(),
    );
    expect(fetch).not.toHaveBeenCalledWith(
      "https://api.fantasyfim.com/leagues/100/drafts",
      expect.anything(),
    );
    expect(screen.queryByRole("link", { name: /View league/ })).not.toBeInTheDocument();
    expect(screen.queryByText("Regular league")).not.toBeInTheDocument();
    expect(leagues.map((league) => league.league_id)).toEqual([9, 100, 42, 20]);
  });

  it("defaults to 2026 and refetches offseason links for the selected year", async () => {
    const fetch = vi.fn(async (url: string) => ({
      ok: true,
      json: async () =>
        url.startsWith("https://api.fantasyfim.com/leagues?year=")
          ? [
              {
                league_id: url.endsWith("2025") ? 25 : 26,
                league_name: url.endsWith("2025") ? "2025 Offseason" : "2026 Offseason",
                is_fim: false,
                offseason: true,
                year: url.endsWith("2025") ? 2025 : 2026,
              },
            ]
          : [{ draft_id: url.includes("/25/") ? 250 : 260, event_key: "event", rounds: 2 }],
    }));
    vi.stubGlobal("fetch", fetch);
    renderPage(true);
    const select = screen.getByRole("combobox", { name: "Offseason year" });
    expect(select).toHaveValue("2026");
    expect(Array.from(select.querySelectorAll("option"), (option) => option.value)).toEqual([
      "2027",
      "2026",
      "2025",
    ]);
    expect(await screen.findByRole("link", { name: /2026 Offseason/ })).toHaveAttribute(
      "href",
      "/drafts/260",
    );
    fireEvent.change(select, { target: { value: "2025" } });
    expect(await screen.findByRole("link", { name: /2025 Offseason/ })).toHaveAttribute(
      "href",
      "/drafts/250",
    );
    expect(screen.queryByRole("link", { name: /2026 Offseason/ })).not.toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith(
      "https://api.fantasyfim.com/leagues?year=2025",
      expect.anything(),
    );
    expect(fetch).toHaveBeenCalledWith(
      "https://api.fantasyfim.com/leagues/25/drafts",
      expect.anything(),
    );
  });

  it("only looks up links when their cards approach the viewport", async () => {
    const intersections = new Map<Element, (visible: boolean) => void>();
    vi.stubGlobal(
      "IntersectionObserver",
      class {
        constructor(private callback: (entries: { isIntersecting: boolean }[]) => void) {}
        observe(element: Element) {
          intersections.set(element, (visible) => this.callback([{ isIntersecting: visible }]));
        }
        disconnect() {}
      },
    );
    const fetch = vi.fn(async (url: string) => ({
      ok: true,
      json: async () =>
        url === "https://api.fantasyfim.com/leagues?year=2026"
          ? [
              {
                league_id: 2,
                league_name: "Latest offseason",
                is_fim: false,
                offseason: true,
                year: 2026,
              },
              {
                league_id: 1,
                league_name: "Earlier offseason",
                is_fim: false,
                offseason: true,
                year: 2025,
              },
            ]
          : [{ draft_id: url.includes("/2/") ? 20 : 10, event_key: "event", rounds: 2 }],
    }));
    vi.stubGlobal("fetch", fetch);
    renderPage(true);
    const firstCard = (await screen.findByRole("heading", { name: "Latest offseason" })).closest(
      "li",
    )!;
    const secondCard = screen.getByRole("heading", { name: "Earlier offseason" }).closest("li")!;
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    act(() => intersections.get(firstCard)!(false));
    expect(fetch).toHaveBeenCalledTimes(1);
    act(() => intersections.get(firstCard)!(true));
    expect(await screen.findByRole("link", { name: /Latest offseason/ })).toHaveAttribute(
      "href",
      "/drafts/20",
    );
    expect(fetch).not.toHaveBeenCalledWith(
      "https://api.fantasyfim.com/leagues/1/drafts",
      expect.anything(),
    );
    act(() => intersections.get(secondCard)!(true));
    expect(await screen.findByRole("link", { name: /Earlier offseason/ })).toHaveAttribute(
      "href",
      "/drafts/10",
    );
  });

  it("omits offseason leagues with no drafts", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => ({
        ok: true,
        json: async () =>
          url === "https://api.fantasyfim.com/leagues?year=2026"
            ? [
                {
                  league_id: 1,
                  league_name: "Empty offseason",
                  is_fim: false,
                  offseason: true,
                  year: 2026,
                },
                {
                  league_id: 2,
                  league_name: "Ready offseason",
                  is_fim: false,
                  offseason: true,
                  year: 2026,
                },
              ]
            : url === "https://api.fantasyfim.com/leagues/1/drafts"
              ? []
              : [{ draft_id: 7, league_id: 2, event_key: "2026ready", rounds: 2 }],
      })),
    );
    renderPage(true);
    expect(await screen.findByRole("link", { name: "Ready offseason" })).toHaveAttribute(
      "href",
      "/drafts/7",
    );
    await waitFor(() => expect(screen.queryByText("Empty offseason")).not.toBeInTheDocument());
  });

  it("shows an empty state when offseason leagues have no drafts", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => ({
        ok: true,
        json: async () =>
          url === "https://api.fantasyfim.com/leagues?year=2026"
            ? [
                {
                  league_id: 1,
                  league_name: "Empty offseason",
                  is_fim: false,
                  offseason: true,
                  year: 2026,
                },
              ]
            : [],
      })),
    );
    renderPage(true);
    expect(await screen.findByText("No offseason drafts are available yet.")).toBeInTheDocument();
  });

  it("retries a failed draft lookup while preserving other offseason links", async () => {
    let failed = false;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url === "https://api.fantasyfim.com/leagues/2/drafts" && !failed) {
          failed = true;
          return { ok: false, status: 503 };
        }
        return {
          ok: true,
          json: async () =>
            url === "https://api.fantasyfim.com/leagues?year=2026"
              ? [
                  {
                    league_id: 1,
                    league_name: "Ready offseason",
                    is_fim: false,
                    offseason: true,
                    year: 2026,
                  },
                  {
                    league_id: 2,
                    league_name: "Retry offseason",
                    is_fim: false,
                    offseason: true,
                    year: 2026,
                  },
                ]
              : [
                  {
                    draft_id: url.includes("/2/") ? 8 : 7,
                    event_key: url.includes("/2/") ? "2026retry" : "2026ready",
                    rounds: 2,
                  },
                ],
        };
      }),
    );
    renderPage(true);
    expect(await screen.findByRole("button", { name: "Retry offseason" })).toHaveAttribute(
      "title",
      "Draft couldn’t be loaded. Click to retry.",
    );
    expect(await screen.findByRole("link", { name: "Ready offseason" })).toHaveAttribute(
      "href",
      "/drafts/7",
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry offseason" }));
    expect(await screen.findByRole("link", { name: "Retry offseason" })).toHaveAttribute(
      "href",
      "/drafts/8",
    );
  });

  it("shows the offseason empty state", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => [
          { league_id: 1, league_name: "Regular league", is_fim: true, year: 2026 },
        ],
      }),
    );
    renderPage(true);
    expect(await screen.findByText("No offseasons are available yet.")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Offseason year" })).toHaveValue("2026");
  });

  it("retries a failed offseason request", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce({ ok: false, status: 503 })
        .mockResolvedValueOnce({ ok: true, json: async () => [] }),
    );
    renderPage(true);
    expect(await screen.findByRole("alert")).toHaveTextContent("Offseasons couldn’t be loaded");
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("No offseasons are available yet.")).toBeInTheDocument();
  });
});

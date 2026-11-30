export function RouteLoadingSkeleton({
  variant = "list",
}: {
  variant?: "list" | "cards" | "ledger";
}) {
  return (
    <div className="container mx-auto p-4 sm:p-6 space-y-5 max-w-7xl animate-pulse" aria-busy="true">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="space-y-2">
          <div className="h-7 w-56 rounded-xl bg-muted/70" />
          <div className="h-4 w-80 max-w-full rounded-lg bg-muted/50" />
        </div>
        <div className="h-10 w-36 rounded-xl bg-muted/60" />
      </div>

      {variant === "cards" && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3, 4, 5, 6].map((idx) => (
            <div key={idx} className="h-32 rounded-2xl border border-border/50 bg-card/60" />
          ))}
        </div>
      )}

      {variant === "ledger" && (
        <>
          <div className="h-11 w-full rounded-xl bg-muted/50" />
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            {[1, 2, 3, 4].map((idx) => (
              <div key={idx} className="h-24 rounded-2xl border border-border/50 bg-card/60" />
            ))}
          </div>
          <div className="h-80 w-full rounded-2xl border border-border/50 bg-card/60" />
        </>
      )}

      {variant === "list" && (
        <div className="space-y-3">
          {[1, 2, 3, 4, 5].map((idx) => (
            <div key={idx} className="h-20 rounded-2xl border border-border/50 bg-card/60" />
          ))}
        </div>
      )}
    </div>
  );
}

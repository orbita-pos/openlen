"use client";

// Active experiment surface inside `InsightsPanel`:
//   - `draft` → shows «Comparar A y B» / «Lanzar 50/50» modal launcher
//   - `running` | `winner_ready` | `inconclusive` | `paused_harm` → renders `AbDecisionCard`
import "../chat/new-chat.css";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { Columns2 } from "lucide-react";

import type { AbExperimentView } from "@/lib/ab/types";
import { AbCompareModal } from "./ab-compare-modal";
import { AbDecisionCard } from "./ab-decision-card";

export function AbExperimentCard({
  experiment,
  onUpdated,
  onCompare,
}: {
  experiment: AbExperimentView;
  onUpdated: (updated: AbExperimentView) => void;
  /** Where the two are compared, when it isn't here. */
  onCompare?: () => void;
}) {
  const t = useTranslations("panelsChat");
  const [comparing, setComparing] = useState(false);

  if (experiment.status === "draft") {
    return (
      <div className="nc">
        <div
          data-ab-draft-card={experiment.id}
          className="nc-need"
        >
          <p className="text-[13px] fg-faint">{t("ownAssistant.ab.draftTitle")}</p>
          <p className="nc-need-title">{experiment.name}</p>
          {experiment.hypothesis && (
            <p className="nc-need-sub">{experiment.hypothesis}</p>
          )}
          <div className="nc-need-actions">
            <button
              type="button"
              data-ab-open-compare=""
              onClick={() => (onCompare ? onCompare() : setComparing(true))}
              className="nc-btn nc-btn-primary"
            >
              <Columns2 size={14} />
              <span>{t("ownAssistant.ab.compare")}</span>
            </button>
          </div>
        </div>
        {comparing && (
          <AbCompareModal
            experiment={experiment}
            onClose={() => setComparing(false)}
            onUpdated={onUpdated}
          />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-1.5">
      <AbDecisionCard experiment={experiment} onUpdated={onUpdated} />
      {experiment.status === "running" && experiment.metrics && (
        <p className="px-1 text-[12.5px] fg-faint">
          {t("ownAssistant.ab.collectingHint", {
            views: experiment.metrics.a.views + experiment.metrics.b.views,
          })}
        </p>
      )}
    </div>
  );
}

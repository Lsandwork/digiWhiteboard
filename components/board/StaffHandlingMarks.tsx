import clsx from "clsx";
import { GingrHandlingIcon } from "@/components/board/GingrHandlingIcon";
import type { StaffDogHandling } from "@/lib/staff/staff-handling-profiles";

type StaffHandlingMarksProps = {
  handling?: StaffDogHandling | null;
  variant?: "row" | "solo" | "cast";
};

/** Persistent Fighter/Rotation marks and one complete instruction. */
export function StaffHandlingMarks({ handling, variant = "row" }: StaffHandlingMarksProps) {
  if (!handling || (!handling.fighter && !handling.rotation)) return null;

  return (
    <div
      className={clsx(
        "board-handling",
        variant === "solo" && "board-handling--solo",
        variant === "cast" && "board-handling--cast"
      )}
      data-staff-handling="row"
    >
      <div className="board-handling__badges">
        {handling.fighter ? (
          <span className="board-handling-badge board-handling-badge--fighter">
            <GingrHandlingIcon className={handling.fighterIconClass} title={handling.fighterIconTitle} />
            Fighter
          </span>
        ) : null}
        {handling.rotation ? (
          <span className="board-handling-badge board-handling-badge--rotation">
            <GingrHandlingIcon className={handling.rotationIconClass} title={handling.rotationIconTitle} />
            Rotation
          </span>
        ) : null}
      </div>
      {handling.instruction ? <p className="board-handling-instruction">{handling.instruction}</p> : null}
    </div>
  );
}

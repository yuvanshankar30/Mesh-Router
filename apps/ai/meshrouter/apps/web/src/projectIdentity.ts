import type { ProjectIconColor } from "@meshrouter/contracts/project";
import { projectMonogram } from "@meshrouter/shared/projectMonogram";

export interface ProjectIdentity {
  readonly monogram: string;
  readonly color: ProjectIconColor;
}

export function deriveProjectIdentity(projectName: string): ProjectIdentity {
  return {
    monogram: projectMonogram(projectName),
    // Gray until a person picks a colour, as on the phone.
    color: "gray",
  };
}

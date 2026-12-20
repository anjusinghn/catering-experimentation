import {
  SECTION_REGULAR_MENU,
  SECTION_REGULAR_MENU_WITH_TOGGLE,
} from '../../lib/experiment/constants'
import type { Decision } from '../../lib/experiment/constants'
import type { ExperimentConfig } from '../../lib/experiment/config'
import type { PreviewLayout } from '../../data/types'

export type SectionId =
  | typeof SECTION_REGULAR_MENU
  | typeof SECTION_REGULAR_MENU_WITH_TOGGLE

/**
 * Fixed server-side component registry.
 * Section ids come from published config; never from client code.
 */
export const SECTION_REGISTRY: Record<
  SectionId,
  { showToggleWhenEligible: boolean; layout: PreviewLayout }
> = {
  [SECTION_REGULAR_MENU]: {
    showToggleWhenEligible: false,
    layout: 'control',
  },
  [SECTION_REGULAR_MENU_WITH_TOGGLE]: {
    showToggleWhenEligible: true,
    layout: 'treatment',
  },
}

export function resolveSectionId(
  decision: Decision,
  config: ExperimentConfig,
): SectionId {
  if (decision === 'A') return config.variants.A.section as SectionId
  if (decision === 'B') return config.variants.B.section as SectionId
  // OUT → ordinary storefront (control section)
  return SECTION_REGULAR_MENU
}

export function resolveRenderDecision(input: {
  decision: Decision
  config: ExperimentConfig
  cateringAvailable: boolean
  included: boolean
}): {
  sectionId: SectionId
  layout: PreviewLayout
  showToggle: boolean
} {
  // Treatment markup is shown only after inclusion. A pause can leave a
  // visitor bucketed but not included; that visitor keeps the ordinary storefront.
  if (input.decision === 'B' && !input.included) {
    return {
      sectionId: SECTION_REGULAR_MENU,
      layout: 'control',
      showToggle: false,
    }
  }

  const sectionId = resolveSectionId(input.decision, input.config)
  const meta = SECTION_REGISTRY[sectionId]
  const showToggle =
    meta.showToggleWhenEligible &&
    input.cateringAvailable &&
    input.decision === 'B'
  return {
    sectionId,
    layout: meta.layout,
    showToggle,
  }
}

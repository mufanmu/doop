let personalLocal =
  typeof window !== 'undefined' &&
  ((window as Window & { __DOOP_PERSONAL_DESKTOP__?: boolean }).__DOOP_PERSONAL_DESKTOP__ === true ||
    document.documentElement.hasAttribute('data-doop-personal'))
let recoveryNeeded = false

export function configurePersonalLocal(config: { personalLocal?: boolean; recoveryNeeded?: boolean }) {
  personalLocal = config.personalLocal === true
  recoveryNeeded = personalLocal && config.recoveryNeeded === true
}

export function isPersonalLocal() {
  return personalLocal
}

export function needsLocalRecovery() {
  return recoveryNeeded
}

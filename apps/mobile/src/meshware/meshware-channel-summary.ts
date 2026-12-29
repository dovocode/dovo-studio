import type {
  BlindedOracleGate,
  EscrowSettlementReceipt,
  MeshwareChannel,
  MeshwarePeerGrant,
  ProtocolKernel,
} from '@dovo/protocol'

export interface MeshwareChannelsSummary {
  channelCount: number
  kernelCount: number
  totalOperations: number
  totalLenses: number
  passedOracleGates: number
  activeGrantCount: number
  settledReceiptCount: number
}

export function summarizeMeshwareChannels(input: {
  channels: readonly MeshwareChannel[]
  kernels: readonly ProtocolKernel[]
  oracleGates: readonly BlindedOracleGate[]
  grants?: readonly MeshwarePeerGrant[]
  settlements?: readonly EscrowSettlementReceipt[]
}): MeshwareChannelsSummary {
  return {
    channelCount: input.channels.length,
    kernelCount: input.kernels.length,
    totalOperations: input.channels.reduce((sum, ch) => sum + ch.operationCount, 0),
    totalLenses: input.channels.reduce((sum, ch) => sum + ch.lenses.length, 0),
    passedOracleGates: input.oracleGates.filter((gate) => gate.passed).length,
    activeGrantCount: (input.grants ?? []).filter((grant) => !grant.revokedAt).length,
    settledReceiptCount: (input.settlements ?? []).filter((r) => r.status === 'settled').length,
  }
}

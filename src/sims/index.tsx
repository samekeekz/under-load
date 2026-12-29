import { RolloutSim } from './Rollout';
import type { ComponentType } from 'react';
import { Interleave, type SimProps } from './Interleave';
import { ChannelSim, Cores, PoolSim } from './Pool';
import { Composite, Descent, Height } from './Tree';
export const SIMS: Record<string, ComponentType<SimProps>> = { interleave: Interleave, 'btree-descent': Descent, 'btree-height': Height, 'composite-index': Composite, cores: Cores, pool: PoolSim, channel: ChannelSim, rollout: RolloutSim };

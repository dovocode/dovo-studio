import AsyncStorage from '@react-native-async-storage/async-storage'
import type { DetailDraftStorage } from './detail-drafts'

/** Unsent editor text stays in app storage on web; native iOS/Android uses detail-draft-storage.native.ts with file overflow. */
export const detailDraftStorage: DetailDraftStorage = AsyncStorage

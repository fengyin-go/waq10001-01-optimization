import * as station from './station'
import * as traverse from './traverse'
import * as entry from './entry'
import * as climate from './climate'
import * as terrain from './terrain'
import * as specimen from './specimen'
import * as memo from './memo'
import * as coordinate from './coordinate'
import * as image from './image'
import * as drawing from './drawing'
import * as fossil from './fossil'
import * as risk from './risk'
import * as equipment from './equipment'
import * as draftnote from './draftnote'
import * as auditlog from './auditlog'
import * as itinerary from './itinerary'
import * as delivery from './delivery'
import * as relay from './relay'

const DOMAINS = {
  station,
  traverse,
  entry,
  climate,
  terrain,
  specimen,
  memo,
  coordinate,
  image,
  drawing,
  fossil,
  risk,
  equipment,
  draftnote,
  auditlog,
  itinerary,
  delivery,
  relay,
}

export function domainFor(key: string) {
  const domain = DOMAINS[key as keyof typeof DOMAINS]
  if (!domain) throw new Error(`没有登记名为 ${key} 的本地领域模块`)
  return domain
}

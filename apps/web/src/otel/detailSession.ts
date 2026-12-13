import type { DetailAttrs, DetailPut } from './detailFormat.ts'
import { fillSessionControlDetails } from './detailSessionControl.ts'
import { fillSessionWireDetails } from './detailSessionWire.ts'

export function fillSessionDetails(
  operationName: string,
  attrs: DetailAttrs,
  put: DetailPut,
): boolean {
  return (
    fillSessionControlDetails(operationName, attrs, put) ||
    fillSessionWireDetails(operationName, attrs, put)
  )
}

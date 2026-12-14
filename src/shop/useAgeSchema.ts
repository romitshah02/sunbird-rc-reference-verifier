import { useEffect, useState } from 'react'
import { ageThresholds } from '../../server/src/age'
import { resolveSchema } from '../api'
import { isAbort, toFlowError, type FlowError } from '../errors'

export type AgeSchemaState =
  | { status: 'loading' }
  // No age schema is configured on the verifier.
  | { status: 'unconfigured' }
  | { status: 'error'; error: FlowError }
  // The schema has no age_over_NN field, no SD-JWT format or no vct, so the age flag cannot be asked for alone.
  | { status: 'unusable' }
  | { status: 'ready'; thresholds: number[]; format: string }

// The age schema's offerings: the thresholds it declares and the format a request for one of them
// uses. `schemaId` undefined = the verifier's configuration is still loading; null = none is set.
export function useAgeSchema(schemaId: string | null | undefined): AgeSchemaState {
  const [state, setState] = useState<AgeSchemaState>({ status: 'loading' })

  useEffect(() => {
    if (schemaId === undefined) return setState({ status: 'loading' })
    if (schemaId === null) return setState({ status: 'unconfigured' })
    const ctrl = new AbortController()
    setState({ status: 'loading' })
    resolveSchema({ id: schemaId }, ctrl.signal)
      .then((schema) => {
        const thresholds = ageThresholds(schema.fields)
        // Only a format with field selection can ask for the one age flag.
        const format = schema.formats.find((f) => f.requestable && f.fieldSelection)?.format
        setState(thresholds.length > 0 && format && schema.vct ? { status: 'ready', thresholds, format } : { status: 'unusable' })
      })
      .catch((err: unknown) => {
        if (!isAbort(err)) setState({ status: 'error', error: toFlowError(err) })
      })
    return () => ctrl.abort()
  }, [schemaId])

  return state
}

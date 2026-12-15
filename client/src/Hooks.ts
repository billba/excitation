import { useDispatchAppState, useAppStateValue } from "./State";
import { useCallback } from "react";
import { Action, LoadedState } from "./Types";
import { asyncHelpers } from "./state/async";

export enum DispatchBehavior {
  Always,
  UnlessAsyncing,
  UnlessError,
}
export const useDispatchHandler = () => {
  const dispatch = useDispatchAppState();
  const { isAsyncing, isError } = useAsyncHelper();
  const dispatchHandler = useCallback(
    (
      action: Action,
      options?: {
        stopProp?: boolean;
        when?: DispatchBehavior;
      }
    ) => {
      const stopProp = options?.stopProp ?? true;
      const when = options?.when ?? DispatchBehavior.Always;
      return when == DispatchBehavior.UnlessAsyncing && isAsyncing || when == DispatchBehavior.UnlessError && isError
        ? undefined
        : (event: React.MouseEvent) => {
            dispatch(action);
            if (stopProp) event.stopPropagation();
          };
    },
    [isAsyncing, isError, dispatch]
  );

  return {
    dispatchHandler,
    dispatchUnlessAsyncing: (action: Action) =>
      dispatchHandler(action, { when: DispatchBehavior.UnlessAsyncing }),
    dispatchUnlessError: (action: Action) =>
      dispatchHandler(action, { when: DispatchBehavior.UnlessError }),
  };
};

export const useAsyncHelper = () => {
  const { asyncState } = useAppStateValue() as LoadedState;
  return asyncHelpers(asyncState);
}

export const useStopProp = () => {
  return useCallback((e: React.MouseEvent) => e.stopPropagation(), []);
}

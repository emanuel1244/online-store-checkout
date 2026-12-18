import { combineReducers, configureStore } from '@reduxjs/toolkit';
import { TypedUseSelectorHook, useDispatch, useSelector } from 'react-redux';
import { RootStateShape, reducers } from './slices';
import { loadProgress, saveProgress } from './persistence';

const rootReducer = combineReducers(reducers);

export const createAppStore = (preloadedState?: Partial<RootStateShape>, storage: Storage = window.sessionStorage) => {
  const store = configureStore({
    reducer: rootReducer,
    preloadedState: preloadedState ?? loadProgress(storage),
  });
  store.subscribe(() => saveProgress(store.getState(), storage));
  return store;
};

export type AppStore = ReturnType<typeof createAppStore>;
export type AppDispatch = AppStore['dispatch'];
export type RootState = RootStateShape;

export const useAppDispatch: () => AppDispatch = useDispatch;
export const useAppSelector: TypedUseSelectorHook<RootState> = useSelector;

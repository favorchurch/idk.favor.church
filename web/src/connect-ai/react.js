'use client';
/* favor-connect-ai 1.0.1. Generated: do not edit. */
import { createElement, useEffect, useRef } from 'react';

export function ConnectAi({ config, ...attributes }) {
  const element = useRef(null);
  useEffect(() => {
    void import('./connect-ai.js');
  }, []);
  useEffect(() => {
    element.current.config = config;
  }, [config]);
  return createElement('favor-connect-ai', { ...attributes, ref: element });
}

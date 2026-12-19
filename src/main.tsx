import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
// 标题和大字用自托管的思源黑体（Noto Sans SC），不靠系统字体撑场面。
// 只取简体中文和拉丁两个字重子集，避免把上百个分包声明塞进样式表。
import '@fontsource/noto-sans-sc/chinese-simplified-700.css'
import '@fontsource/noto-sans-sc/chinese-simplified-900.css'
import '@fontsource/noto-sans-sc/latin-700.css'
import '@fontsource/noto-sans-sc/latin-900.css'
import './index.css'
import App from './App.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)

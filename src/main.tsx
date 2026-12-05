import { createRoot } from 'react-dom/client'
import '@fontsource-variable/inter'
import '@fontsource-variable/inter/wght-italic.css'
import '@blocknote/mantine/style.css'
import './styles.css'
import './mobile.css'
import { WorkspaceBoundary } from './Startup'
import { App } from './App'

createRoot(document.getElementById('root')!).render(<WorkspaceBoundary><App /></WorkspaceBoundary>)

import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router-dom';
import '@fontsource-variable/archivo';
import './styles.css';
import Root from './Root.jsx';
createRoot(document.getElementById('root')).render(<HashRouter><Root /></HashRouter>);

import {
  create,
  NAlert,
  NButton,
  NCard,
  NCheckbox,
  NCode,
  NCollapse,
  NCollapseItem,
  NCollapseTransition,
  NConfigProvider,
  NDialogProvider,
  NDynamicInput,
  NEmpty,
  NForm,
  NFormItem,
  NGrid,
  NGridItem,
  NIcon,
  NImage,
  NImageGroup,
  NInput,
  NInputGroup,
  NInputNumber,
  NMessageProvider,
  NModal,
  NNotificationProvider,
  NProgress,

  NRadio,
  NRadioGroup,
  NScrollbar,
  NSelect,
  NSkeleton,
  NSpace,
  NSpin,
  NStep,
  NSteps,
  NSwitch,
  NTab,
  NTabPane,
  NTabs,
  NTag,
  NTooltip,
} from 'naive-ui'
import { createApp } from 'vue'
import App from './App.vue'
import 'virtual:uno.css'
import './assets/styles/style.css'

const naive = create({
  components: [
    NAlert,
    NButton,
    NCard,
    NCheckbox,
    NCollapse,
    NCollapseItem,
    NCollapseTransition,
    NConfigProvider,
    NDialogProvider,
    NForm,
    NFormItem,
    NDynamicInput,
    NMessageProvider,
    NModal,
    NNotificationProvider,
    NSpace,
    NSpin,
    NStep,
    NSteps,
    NSwitch,
    NTab,
    NTabPane,
    NTabs,
    NInput,
    NInputGroup,
    NInputNumber,
    NSelect,
    NEmpty,
    NTooltip,
    NIcon,
    NImage,
    NImageGroup,
    NGrid,
    NGridItem,
    NScrollbar,
    NCode,
    NTag,
    NSkeleton,
    NProgress,
    NRadio,
    NRadioGroup,
  ],
})

const app = createApp(App)
app.use(naive)
app.mount('#app')

// 只有导航真正发生才释放监听器和后台渲染，取消离开确认时保留当前表单。
window.addEventListener('pagehide', (event) => {
  if (!event.persisted)
    app.unmount()
})

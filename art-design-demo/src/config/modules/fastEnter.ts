/**
 * 快速入口配置
 * 包含：应用列表、快速链接等配置
 */
import { WEB_LINKS } from '@/utils/constants'
import type { FastEnterConfig } from '@/types/config'

const fastEnterConfig: FastEnterConfig = {
  // 显示条件（屏幕宽度）
  minWidth: 1200,
  // 应用列表
  applications: [
    {
      name: '框架概览',
      description: '框架能力一览',
      icon: 'ri:stack-line',
      iconColor: '#377dff',
      enabled: true,
      order: 1,
      routeName: 'FrameworkOverview'
    },
    {
      name: 'Cesium 演示',
      description: '演示概览与访问统计',
      icon: 'ri:global-line',
      iconColor: '#5D87FF',
      enabled: true,
      order: 2,
      routeName: 'CesiumDemoOverview'
    },
    {
      name: '示例中心',
      description: '47 个示例分类检索',
      icon: 'ri:apps-line',
      iconColor: '#B48DF3',
      enabled: true,
      order: 3,
      routeName: 'CesiumDemoGallery'
    },
    {
      name: '登录页',
      description: '登录入口',
      icon: 'ri:login-box-line',
      iconColor: '#13DEB9',
      enabled: true,
      order: 4,
      routeName: 'Login'
    },
    {
      name: '官方文档',
      description: '使用指南与开发文档',
      icon: 'ri:bill-line',
      iconColor: '#ffb100',
      enabled: true,
      order: 5,
      link: WEB_LINKS.DOCS
    }
  ],
  // 快速链接
  quickLinks: [
    {
      name: '框架概览',
      enabled: true,
      order: 1,
      routeName: 'FrameworkOverview'
    },
    {
      name: '示例中心',
      enabled: true,
      order: 2,
      routeName: 'CesiumDemoGallery'
    },
    {
      name: '登录',
      enabled: true,
      order: 3,
      routeName: 'Login'
    }
  ]
}

export default Object.freeze(fastEnterConfig)

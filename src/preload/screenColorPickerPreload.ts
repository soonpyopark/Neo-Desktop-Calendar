import { contextBridge, ipcRenderer } from 'electron'

contextBridge.exposeInMainWorld('neoScreenColorPicker', {
  pick: (hex: string) => {
    ipcRenderer.send('screen-color-picker:pick', hex)
  },
  cancel: () => {
    ipcRenderer.send('screen-color-picker:cancel')
  },
  getImage: () =>
    ipcRenderer.invoke('screen-color-picker:get-image') as Promise<string | null>
})

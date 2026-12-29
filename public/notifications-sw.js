self.addEventListener('push', (event) => {
  const { title, tab, id } = event.data.json()
  event.waitUntil(
    self.registration.showNotification('ProMart', { body: title, icon: '/app-icon.png', tag: id, data: tab }),
  )
})
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  event.waitUntil(self.clients.openWindow('/tai-khoan#' + encodeURIComponent(event.notification.data)))
})

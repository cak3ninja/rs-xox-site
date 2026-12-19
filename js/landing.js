// "Get the app" dialog.

const appDialog = document.querySelector('#app');

document.querySelector('#get-app').onclick = () => appDialog.showModal();

document.querySelector('#try-demo').onclick = () => {
  appDialog.close();
  document.querySelector('.machine').scrollIntoView({ block: 'center' });
};

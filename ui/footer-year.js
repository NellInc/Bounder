const creditYear = document.querySelector(".copyright [data-current-year]");
if (creditYear) {
  creditYear.textContent = String(new Date().getUTCFullYear());
}

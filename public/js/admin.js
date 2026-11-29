document.addEventListener('DOMContentLoaded', function () {
  document.querySelectorAll('form[data-confirm]').forEach(function (form) {
    form.addEventListener('submit', function (event) {
      if (!window.confirm(form.getAttribute('data-confirm'))) event.preventDefault();
    });
  });

  var file = document.getElementById('csvfile');
  if (file) {
    file.addEventListener('change', function () {
      var chosen = file.files && file.files[0];
      if (!chosen) return;
      var reader = new FileReader();
      reader.onload = function () {
        var area = document.getElementById('csvtext');
        if (area) area.value = String(reader.result || '');
      };
      reader.readAsText(chosen);
    });
  }

  var welcomeFile = document.getElementById('welcomefile');
  if (welcomeFile) {
    var welcomeHidden = document.getElementById('welcome_image');
    var welcomePreview = document.getElementById('welcome_preview');
    welcomeFile.addEventListener('change', function () {
      var chosen = welcomeFile.files && welcomeFile.files[0];
      if (!chosen) return;
      if (chosen.size > 600 * 1024) {
        window.alert('Please choose a photo under 600 KB.');
        welcomeFile.value = '';
        return;
      }
      var reader = new FileReader();
      reader.onload = function () {
        welcomeHidden.value = String(reader.result || '');
        welcomePreview.src = welcomeHidden.value;
      };
      reader.readAsDataURL(chosen);
    });
  }

  function ank(value) {
    if (!/^\d{3}$/.test(value)) return '';
    var sum = 0;
    for (var i = 0; i < value.length; i++) sum += Number(value[i]);
    return String(sum % 10);
  }

  document.querySelectorAll('form.marketcard, form[action="/admin/results/save"]').forEach(function (form) {
    var open = form.querySelector('[name="open_panel"]');
    var close = form.querySelector('[name="close_panel"]');
    var jodi = form.querySelector('[name="jodi"]');
    var auto = form.querySelector('[name="auto_jodi"]');
    if (!open || !close || !jodi || !auto) return;

    var recalc = function () {
      if (!auto.checked) return;
      var a = ank(open.value.trim());
      var b = ank(close.value.trim());
      if (a !== '' && b !== '') jodi.value = a + b;
    };
    open.addEventListener('input', recalc);
    close.addEventListener('input', recalc);
    auto.addEventListener('change', recalc);
  });
});

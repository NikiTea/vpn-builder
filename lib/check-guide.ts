import {version} from './product';

export const commands=[
  ['Windows · PowerShell', `Get-FileHash -LiteralPath 'VPN-Builder-Portable-${version}.exe' -Algorithm SHA256`],
  ['macOS · Apple Silicon',`shasum -a 256 'VPN-Builder-${version}-arm64.dmg'`],
  ['Linux · AppImage x64',`sha256sum 'VPN-Builder-${version}-x86_64.AppImage'`],
] as const;
export const copy={
  ru:{
    title:'Проверка SHA-256',home:'К VPN Builder',
    description:`Сверьте скачанный файл VPN Builder ${version} с данными релиза GitHub. Браузер проверит файл на вашем устройстве без отправки на сервер.`,
    intro:'Размер и имя файла могут совпадать у разных копий. Сравните содержимое с данными GitHub Releases перед запуском.',
    movie:'Два файла одного размера',length:'24 секунды · Без звука',
    transcript:'Что показано в ролике',
    demo:'В ролике показана версия 1.2.1 и два файла по 153 224 317 байт. Сейчас сайт сверяет сборки 1.2.2. На сайте открываем «Скачать VPN Builder», затем «Проверить скачанный файл». Сборка Portable из архива GitHub Actions совпадает с релизом. Второй файл заполнен нулями. Браузер показывает предупреждение.',
    manual:'Как проверить вручную',
    steps:'Откройте терминал в папке со скачанным файлом. Подставьте его точное имя в команду для своей системы. Сравните все 64 символа полученной суммы со значением SHA-256 для того же файла на странице релиза. Регистр букв не важен.',
    mismatch:'Если сумма отличается, проверьте версию и платформу. Не запускайте файл с несовпадающей суммой. Загрузите копию со страницы релиза и проверьте снова.',
    caution:'Совпадение подтверждает, что содержимое соответствует опубликованной контрольной сумме. Это не цифровая подпись и не гарантия безопасности программы.',
    link:'Открыть файлы релиза',nojs:'Для проверки в браузере включите JavaScript или используйте команды ниже.',
  },
  en:{
    title:'Check SHA-256',home:'Back to VPN Builder',
    description:`Compare your VPN Builder ${version} download with the GitHub release. Your browser checks the file locally without uploading it.`,
    intro:'Two files can have the same size and name. Check your copy against the GitHub release before you run it.',
    movie:'Two files of the same size',length:'24 seconds · Silent',
    transcript:'What happens in the video',
    demo:'The video shows 1.2.1 and two files of 153,224,317 bytes each. The live checker verifies version 1.2.2. On the site, open “Download VPN Builder”, then “Verify a downloaded file”. The Portable build from GitHub Actions matches the release. The other file contains only zeros. The browser flags the mismatch.',
    manual:'Check using the terminal',
    steps:'Open your terminal in the folder containing the package. Substitute the exact file name in the command for your system. Compare all 64 characters of the digest with the SHA-256 value on GitHub for that file. Letter case does not matter.',
    mismatch:'If the hash differs, check your version and platform. Do not run a mismatched file. Download a fresh copy from the release page and try again.',
    caution:'A match confirms the file corresponds to the published checksum. It cannot establish the identity of the signer or guarantee that the application is safe.',
    link:'View release files',nojs:'Enable JavaScript for the browser check or use the commands below.',
  },
};

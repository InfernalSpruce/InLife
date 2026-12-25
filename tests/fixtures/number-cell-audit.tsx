import {useState} from 'react'
import {createRoot} from 'react-dom/client'
import {NumberCell} from '../../src/FieldCells'
import type {Cell} from '../../src/model'
function Fixture(){const [value,setValue]=useState<Cell>('');const [money,setMoney]=useState<Cell>(12.25);return <><NumberCell field={{id:'n',name:'Number',kind:'number'}} value={value} update={setValue}/><output id="value">{JSON.stringify(value)}</output><NumberCell field={{id:'money',name:'Money',kind:'number',numberFormat:'RUB',decimals:2}} value={money} update={setMoney}/><output id="money">{JSON.stringify(money)}</output></>}
createRoot(document.getElementById('root')!).render(<Fixture/>)
